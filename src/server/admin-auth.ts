import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const ADMIN_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const SESSION_TTL_MS = ADMIN_SESSION_MAX_AGE_SECONDS * 1000;

type StoredAdmin = {
  version: 1;
  username: string;
  salt: string;
  passwordHash: string;
  mustChangePassword: boolean;
  updatedAt: string;
};

export type AdminSession = {
  username: string;
  mustChangePassword: boolean;
  expiresAt: number;
};

type SessionRecord = {
  tokenHash: string;
  username: string;
  expiresAt: number;
};

type StoredSessions = {
  version: 1;
  sessions: SessionRecord[];
};

export class AdminAuthError extends Error {
  constructor(public code: 'INVALID_CREDENTIALS' | 'INVALID_SESSION' | 'WEAK_PASSWORD') {
    super(code);
  }
}

function passwordHash(password: string, salt: string) {
  return scryptSync(password, salt, 64).toString('hex');
}

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function passwordMatches(password: string, stored: StoredAdmin) {
  const expected = Buffer.from(stored.passwordHash, 'hex');
  const actual = Buffer.from(passwordHash(password, stored.salt), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createAdminAuthService({
  dataDir,
  defaultUsername = 'willhsu',
  defaultPassword = '123455',
  now = () => Date.now(),
}: {
  dataDir: string;
  defaultUsername?: string;
  defaultPassword?: string;
  now?: () => number;
}) {
  const authFile = path.join(dataDir, 'auth.json');
  const sessionsFile = path.join(dataDir, 'sessions.json');
  const sessions = new Map<string, SessionRecord>();
  let admin: StoredAdmin | null = null;
  let sessionWriteQueue = Promise.resolve();

  async function writeJsonAtomically(file: string, value: unknown) {
    await mkdir(dataDir, { recursive: true });
    const temporaryFile = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temporaryFile, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    await rename(temporaryFile, file);
  }

  async function persistAdmin(next: StoredAdmin) {
    await writeJsonAtomically(authFile, next);
    admin = next;
  }

  function persistSessions() {
    sessionWriteQueue = sessionWriteQueue
      .catch(() => undefined)
      .then(() => writeJsonAtomically(sessionsFile, {
        version: 1,
        sessions: Array.from(sessions.values()),
      } satisfies StoredSessions));
    return sessionWriteQueue;
  }

  async function initialize() {
    await mkdir(dataDir, { recursive: true });
    try {
      const parsed = JSON.parse(await readFile(authFile, 'utf8')) as StoredAdmin;
      if (!parsed.username || !parsed.salt || !parsed.passwordHash) throw new Error('Invalid admin auth file');
      admin = parsed;
    } catch (error: any) {
      if (error?.code !== 'ENOENT') throw error;
      const salt = randomBytes(16).toString('hex');
      await persistAdmin({
        version: 1,
        username: defaultUsername,
        salt,
        passwordHash: passwordHash(defaultPassword, salt),
        mustChangePassword: true,
        updatedAt: new Date(now()).toISOString(),
      });
    }

    let shouldRewriteSessions = false;
    try {
      const parsed = JSON.parse(await readFile(sessionsFile, 'utf8')) as StoredSessions;
      if (parsed.version !== 1 || !Array.isArray(parsed.sessions)) {
        throw new Error('Invalid admin sessions file');
      }

      const current = requireAdmin();
      for (const session of parsed.sessions) {
        const valid = typeof session?.tokenHash === 'string'
          && /^[a-f0-9]{64}$/.test(session.tokenHash)
          && session.username === current.username
          && Number.isFinite(session.expiresAt)
          && session.expiresAt > now();
        if (!valid) {
          shouldRewriteSessions = true;
          continue;
        }
        sessions.set(session.tokenHash, session);
      }
    } catch (error: any) {
      if (error?.code !== 'ENOENT' && error?.message !== 'Invalid admin sessions file' && !(error instanceof SyntaxError)) {
        throw error;
      }
      sessions.clear();
      shouldRewriteSessions = true;
    }

    if (shouldRewriteSessions) await persistSessions();
  }

  function requireAdmin() {
    if (!admin) throw new Error('Admin auth service is not initialized');
    return admin;
  }

  async function createSession(): Promise<{ token: string; session: AdminSession }> {
    const current = requireAdmin();
    const token = randomBytes(32).toString('base64url');
    const session: AdminSession = {
      username: current.username,
      mustChangePassword: current.mustChangePassword,
      expiresAt: now() + SESSION_TTL_MS,
    };
    sessions.set(tokenHash(token), {
      tokenHash: tokenHash(token),
      username: session.username,
      expiresAt: session.expiresAt,
    });
    await persistSessions();
    return { token, session };
  }

  function getSession(token: string | undefined): AdminSession | null {
    if (!token) return null;
    const key = tokenHash(token);
    const session = sessions.get(key);
    if (!session) return null;
    if (session.expiresAt <= now()) {
      sessions.delete(key);
      void persistSessions();
      return null;
    }
    return {
      username: session.username,
      mustChangePassword: requireAdmin().mustChangePassword,
      expiresAt: session.expiresAt,
    };
  }

  async function login(username: string, password: string) {
    const current = requireAdmin();
    if (username !== current.username || !passwordMatches(password, current)) {
      throw new AdminAuthError('INVALID_CREDENTIALS');
    }
    return await createSession();
  }

  async function logout(token: string | undefined) {
    if (token) sessions.delete(tokenHash(token));
    await persistSessions();
  }

  async function changePassword(token: string | undefined, currentPassword: string, newPassword: string) {
    if (!getSession(token)) throw new AdminAuthError('INVALID_SESSION');
    const current = requireAdmin();
    if (!passwordMatches(currentPassword, current)) throw new AdminAuthError('INVALID_CREDENTIALS');
    if (newPassword.length < 8) throw new AdminAuthError('WEAK_PASSWORD');

    const salt = randomBytes(16).toString('hex');
    await persistAdmin({
      ...current,
      salt,
      passwordHash: passwordHash(newPassword, salt),
      mustChangePassword: false,
      updatedAt: new Date(now()).toISOString(),
    });

    sessions.clear();
    await persistSessions();
    return await createSession();
  }

  return {
    initialize,
    login,
    logout,
    getSession,
    changePassword,
  };
}
