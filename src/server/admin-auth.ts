import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { createWriteQueue, inTransaction } from './persistence';

export const ADMIN_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const SESSION_TTL_MS = ADMIN_SESSION_MAX_AGE_SECONDS * 1000;
type StoredAdmin = { version: 1; username: string; salt: string; passwordHash: string; mustChangePassword: boolean; updatedAt: string };
export type AdminSession = { username: string; mustChangePassword: boolean; expiresAt: number };
type SessionRecord = { tokenHash: string; username: string; expiresAt: number };
type AuthState = { version: 1; admin: StoredAdmin; sessions: SessionRecord[] };

export class AdminAuthError extends Error {
  constructor(public code: 'INVALID_CREDENTIALS' | 'INVALID_SESSION' | 'WEAK_PASSWORD') { super(code); }
}
function passwordHash(password: string, salt: string) { return scryptSync(password, salt, 64).toString('hex'); }
function tokenHash(token: string) { return createHash('sha256').update(token).digest('hex'); }
function passwordMatches(password: string, stored: StoredAdmin) {
  const expected = Buffer.from(stored.passwordHash, 'hex');
  const actual = Buffer.from(passwordHash(password, stored.salt), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
function adminFromRow(row: any): StoredAdmin {
  return { version: 1, username: row.username, salt: row.salt, passwordHash: row.password_hash,
    mustChangePassword: Boolean(row.must_change_password), updatedAt: new Date(row.updated_at).toISOString() };
}

export const DEFAULT_ADMIN_USERNAME = 'admin';

export function createAdminAuthService({
  dataDir,
  pool,
  defaultUsername = process.env.ADMIN_USERNAME,
  defaultPassword = process.env.ADMIN_PASSWORD,
  now = () => Date.now(),
  onBootstrapPassword = (username, password) => {
    console.warn(`[LottoLuck] Initialized admin account "${username}" with one-time password: ${password} (must be changed on first login)`);
  },
}: {
  dataDir: string;
  pool?: Pool | null;
  defaultUsername?: string;
  defaultPassword?: string;
  now?: () => number;
  onBootstrapPassword?: (username: string, password: string) => void;
}) {
  const stateFile = path.join(dataDir, 'auth-state.json');
  let admin: StoredAdmin | null = null;
  let sessions = new Map<string, SessionRecord>();
  const enqueue = createWriteQueue();

  function requireAdmin() { if (!admin) throw new Error('Admin auth service is not initialized'); return admin; }
  function validSessions(records: SessionRecord[], user: StoredAdmin) {
    return records.filter(s => typeof s?.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(s.tokenHash)
      && s.username === user.username && Number.isFinite(s.expiresAt) && s.expiresAt > now());
  }
  function publish(state: AuthState) {
    admin = state.admin;
    sessions = new Map(validSessions(state.sessions, state.admin).map(s => [s.tokenHash, s]));
  }
  async function readOptional(file: string) {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error: any) { if (error?.code === 'ENOENT') return null; throw error; }
  }
  async function readLegacyState(): Promise<AuthState> {
    const combined = await readOptional(stateFile);
    let user = combined?.admin || await readOptional(path.join(dataDir, 'auth.json'));
    if (!user) {
      const resolvedUsername = (defaultUsername || '').trim() || DEFAULT_ADMIN_USERNAME;
      let resolvedPassword: string;
      let generated = false;
      if (defaultPassword !== undefined && defaultPassword !== '') {
        if (defaultPassword.length < 8) throw new AdminAuthError('WEAK_PASSWORD');
        resolvedPassword = defaultPassword;
      } else {
        resolvedPassword = randomBytes(16).toString('base64url');
        generated = true;
      }
      const salt = randomBytes(16).toString('hex');
      user = {
        version: 1,
        username: resolvedUsername,
        salt,
        passwordHash: passwordHash(resolvedPassword, salt),
        mustChangePassword: true,
        updatedAt: new Date(now()).toISOString(),
      } satisfies StoredAdmin;
      if (generated) onBootstrapPassword(resolvedUsername, resolvedPassword);
    }
    if (!user.username || !user.salt || !/^[a-f0-9]{128}$/.test(user.passwordHash || '')) throw new Error('Invalid admin auth file');
    let records: SessionRecord[] = [];
    try { records = combined ? combined.sessions : (await readOptional(path.join(dataDir, 'sessions.json')))?.sessions; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    return { version: 1, admin: user, sessions: validSessions(Array.isArray(records) ? records : [], user) };
  }
  async function persistFile(state: AuthState) {
    await mkdir(dataDir, { recursive: true });
    const temporaryFile = `${stateFile}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temporaryFile, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await rename(temporaryFile, stateFile);
  }
  async function initialize() {
    if (!pool) {
      const state = await readLegacyState();
      await persistFile(state);
      publish(state);
      return;
    }
    // PostgreSQL is authoritative. Legacy sessions are imported only alongside
    // a first-time user migration, never because a revoked session table is empty.
    const state = await inTransaction(pool, async client => {
      await client.query("select pg_advisory_xact_lock(hashtext('lottoluck-auth-initialize'))");
      const { rows } = await client.query('select username, salt, password_hash, must_change_password, updated_at from admin_users order by updated_at desc limit 1');
      let user: StoredAdmin;
      if (rows.length) user = adminFromRow(rows[0]);
      else {
        const marker = await client.query("select key from system_settings where key = 'storage_auth_v2'");
        if (marker.rows.length) throw new Error('Authoritative admin account is missing');
        const legacy = await readLegacyState();
        user = legacy.admin;
        await client.query('insert into admin_users (username, salt, password_hash, must_change_password, updated_at) values ($1, $2, $3, $4, $5)',
          [user.username, user.salt, user.passwordHash, user.mustChangePassword, user.updatedAt]);
        for (const s of legacy.sessions) await client.query('insert into admin_sessions (token_hash, username, expires_at) values ($1, $2, $3) on conflict (token_hash) do nothing', [s.tokenHash, s.username, s.expiresAt]);
      }
      await client.query("insert into system_settings (key, value) values ('storage_auth_v2', '{\"authority\":\"postgres\"}'::jsonb) on conflict (key) do nothing");
      await client.query('delete from admin_sessions where expires_at <= $1', [now()]);
      const result = await client.query('select token_hash, username, expires_at from admin_sessions where expires_at > $1 and username = $2', [now(), user.username]);
      return { version: 1 as const, admin: user, sessions: result.rows.map(s => ({ tokenHash: s.token_hash, username: s.username, expiresAt: Number(s.expires_at) })) };
    });
    publish(state);
  }
  function newSession(user: StoredAdmin) {
    const token = randomBytes(32).toString('base64url');
    const record: SessionRecord = { tokenHash: tokenHash(token), username: user.username, expiresAt: now() + SESSION_TTL_MS };
    return { token, record, session: { username: user.username, mustChangePassword: user.mustChangePassword, expiresAt: record.expiresAt } };
  }
  function getSession(token: string | undefined): AdminSession | null {
    if (!token) return null;
    const record = sessions.get(tokenHash(token));
    if (!record || record.expiresAt <= now()) return null;
    return { username: record.username, mustChangePassword: requireAdmin().mustChangePassword, expiresAt: record.expiresAt };
  }
  function login(username: string, password: string) {
    return enqueue(async () => {
      const user = requireAdmin();
      if (username !== user.username || !passwordMatches(password, user)) throw new AdminAuthError('INVALID_CREDENTIALS');
      const next = newSession(user);
      const state: AuthState = { version: 1, admin: user, sessions: [...sessions.values(), next.record] };
      if (pool) await pool.query('insert into admin_sessions (token_hash, username, expires_at) values ($1, $2, $3)', [next.record.tokenHash, username, next.record.expiresAt]);
      else await persistFile(state);
      publish(state);
      return { token: next.token, session: next.session };
    });
  }
  function logout(token: string | undefined) {
    return enqueue(async () => {
      const hash = token ? tokenHash(token) : '';
      const state: AuthState = { version: 1, admin: requireAdmin(), sessions: [...sessions.values()].filter(s => s.tokenHash !== hash) };
      if (pool) await pool.query('delete from admin_sessions where token_hash = $1', [hash]);
      else await persistFile(state);
      publish(state);
    });
  }
  function changePassword(token: string | undefined, currentPassword: string, newPassword: string) {
    return enqueue(async () => {
      if (!getSession(token)) throw new AdminAuthError('INVALID_SESSION');
      const current = requireAdmin();
      if (!passwordMatches(currentPassword, current)) throw new AdminAuthError('INVALID_CREDENTIALS');
      if (newPassword.length < 8) throw new AdminAuthError('WEAK_PASSWORD');
      const salt = randomBytes(16).toString('hex');
      const user: StoredAdmin = { ...current, salt, passwordHash: passwordHash(newPassword, salt), mustChangePassword: false, updatedAt: new Date(now()).toISOString() };
      const next = newSession(user);
      const state: AuthState = { version: 1, admin: user, sessions: [next.record] };
      if (pool) await inTransaction(pool, async client => {
        const changed = await client.query('update admin_users set salt = $1, password_hash = $2, must_change_password = false, updated_at = $3 where username = $4 and password_hash = $5 returning username',
          [user.salt, user.passwordHash, user.updatedAt, user.username, current.passwordHash]);
        if (changed.rowCount !== 1) throw new AdminAuthError('INVALID_CREDENTIALS');
        await client.query('delete from admin_sessions where username = $1', [user.username]);
        await client.query('insert into admin_sessions (token_hash, username, expires_at) values ($1, $2, $3)', [next.record.tokenHash, user.username, next.record.expiresAt]);
      });
      else await persistFile(state);
      publish(state);
      return { token: next.token, session: next.session };
    });
  }
  return { initialize, login, logout, getSession, changePassword };
}
export type AdminAuthService = ReturnType<typeof createAdminAuthService>;
