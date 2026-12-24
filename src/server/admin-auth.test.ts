import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_SESSION_MAX_AGE_SECONDS, AdminAuthError, createAdminAuthService } from './admin-auth';

describe('admin auth service', () => {
  it('creates the default admin, forces a password change, and persists the new password', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    const service = createAdminAuthService({ dataDir });
    await service.initialize();

    const initial = await service.login('willhsu', '123455');
    expect(initial.session.mustChangePassword).toBe(true);

    const changed = await service.changePassword(initial.token, '123455', 'new-password-123');
    expect(changed.session.mustChangePassword).toBe(false);
    expect(service.getSession(initial.token)).toBeNull();

    const reloaded = createAdminAuthService({ dataDir });
    await reloaded.initialize();
    await expect(reloaded.login('willhsu', '123455')).rejects.toBeInstanceOf(AdminAuthError);
    expect((await reloaded.login('willhsu', 'new-password-123')).session.mustChangePassword).toBe(false);
  });

  it('rejects invalid credentials and weak replacement passwords', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    const service = createAdminAuthService({ dataDir });
    await service.initialize();

    await expect(service.login('willhsu', 'wrong')).rejects.toBeInstanceOf(AdminAuthError);
    const login = await service.login('willhsu', '123455');
    await expect(service.changePassword(login.token, '123455', 'short')).rejects.toMatchObject({
      code: 'WEAK_PASSWORD',
    });
  });

  it('restores an active session after the service restarts and persists logout', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    const service = createAdminAuthService({ dataDir });
    await service.initialize();
    const login = await service.login('willhsu', '123455');

    const restarted = createAdminAuthService({ dataDir });
    await restarted.initialize();
    expect(restarted.getSession(login.token)).toMatchObject({
      username: 'willhsu',
      mustChangePassword: true,
    });

    await restarted.logout(login.token);
    const afterLogout = createAdminAuthService({ dataDir });
    await afterLogout.initialize();
    expect(afterLogout.getSession(login.token)).toBeNull();
  });

  it('drops expired sessions while loading the persisted cache', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    let currentTime = Date.now();
    const service = createAdminAuthService({ dataDir, now: () => currentTime });
    await service.initialize();
    const login = await service.login('willhsu', '123455');

    currentTime += ADMIN_SESSION_MAX_AGE_SECONDS * 1000 + 1;
    const restarted = createAdminAuthService({ dataDir, now: () => currentTime });
    await restarted.initialize();
    expect(restarted.getSession(login.token)).toBeNull();
  });
});

it('never falls back to JSON when the configured PostgreSQL authority is unavailable', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-authority-'));
  const fileService = createAdminAuthService({ dataDir }); await fileService.initialize();
  const unavailable = { connect: async () => { throw new Error('database unavailable'); } } as any;
  const service = createAdminAuthService({ dataDir, pool: unavailable });
  await expect(service.initialize()).rejects.toThrow('database unavailable');
  await expect(service.login('willhsu', '123455')).rejects.toThrow('not initialized');
});
