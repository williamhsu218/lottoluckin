import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_MAX_AGE_SECONDS, AdminAuthError, createAdminAuthService } from './admin-auth';

const TEST_ADMIN = {
  defaultUsername: 'test-admin',
  defaultPassword: 'initial-test-password',
};

describe('admin auth service', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('creates the default admin, forces a password change, and persists the new password', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    const service = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await service.initialize();

    const initial = await service.login('test-admin', 'initial-test-password');
    expect(initial.session.mustChangePassword).toBe(true);

    const changed = await service.changePassword(initial.token, 'initial-test-password', 'new-password-123');
    expect(changed.session.mustChangePassword).toBe(false);
    expect(service.getSession(initial.token)).toBeNull();

    const reloaded = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await reloaded.initialize();
    await expect(reloaded.login('test-admin', 'initial-test-password')).rejects.toBeInstanceOf(AdminAuthError);
    expect((await reloaded.login('test-admin', 'new-password-123')).session.mustChangePassword).toBe(false);
  });

  it('rejects invalid credentials and weak replacement passwords', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    const service = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await service.initialize();

    await expect(service.login('test-admin', 'wrong')).rejects.toBeInstanceOf(AdminAuthError);
    const login = await service.login('test-admin', 'initial-test-password');
    await expect(service.changePassword(login.token, 'initial-test-password', 'short')).rejects.toMatchObject({
      code: 'WEAK_PASSWORD',
    });
  });

  it('restores an active session after the service restarts and persists logout', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    const service = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await service.initialize();
    const login = await service.login('test-admin', 'initial-test-password');

    const restarted = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await restarted.initialize();
    expect(restarted.getSession(login.token)).toMatchObject({
      username: 'test-admin',
      mustChangePassword: true,
    });

    await restarted.logout(login.token);
    const afterLogout = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await afterLogout.initialize();
    expect(afterLogout.getSession(login.token)).toBeNull();
  });

  it('drops expired sessions while loading the persisted cache', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-'));
    let currentTime = Date.now();
    const service = createAdminAuthService({ dataDir, ...TEST_ADMIN, now: () => currentTime });
    await service.initialize();
    const login = await service.login('test-admin', 'initial-test-password');

    currentTime += ADMIN_SESSION_MAX_AGE_SECONDS * 1000 + 1;
    const restarted = createAdminAuthService({ dataDir, ...TEST_ADMIN, now: () => currentTime });
    await restarted.initialize();
    expect(restarted.getSession(login.token)).toBeNull();
  });

  it('auto-generates a one-time high-entropy password for default user "admin" when no password is configured and does not log again after restart', async () => {
    vi.stubEnv('ADMIN_USERNAME', '');
    vi.stubEnv('ADMIN_PASSWORD', '');
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-bootstrap-'));
    const onBootstrapPassword = vi.fn<(username: string, password: string) => void>();
    const service = createAdminAuthService({ dataDir, onBootstrapPassword });
    await service.initialize();

    expect(onBootstrapPassword).toHaveBeenCalledTimes(1);
    const [generatedUsername, generatedPassword] = onBootstrapPassword.mock.calls[0];
    expect(generatedUsername).toBe('admin');
    expect(generatedPassword).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const login = await service.login('admin', generatedPassword);
    expect(login.session.mustChangePassword).toBe(true);

    const onRestartBootstrap = vi.fn<(username: string, password: string) => void>();
    const restarted = createAdminAuthService({ dataDir, onBootstrapPassword: onRestartBootstrap });
    await restarted.initialize();
    expect(onRestartBootstrap).not.toHaveBeenCalled();
    expect((await restarted.login('admin', generatedPassword)).session.username).toBe('admin');
  });

  it('rejects an explicitly configured defaultPassword shorter than 8 characters during initialization', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-weak-'));
    const service = createAdminAuthService({ dataDir, defaultUsername: 'test-admin', defaultPassword: 'short' });
    await expect(service.initialize()).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
  });

  it('does not require or validate defaultPassword when an admin account already exists', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-existing-'));
    const initial = createAdminAuthService({ dataDir, ...TEST_ADMIN });
    await initial.initialize();

    const onBootstrapPassword = vi.fn<(username: string, password: string) => void>();
    const reloaded = createAdminAuthService({ dataDir, defaultPassword: 'short', onBootstrapPassword });
    await reloaded.initialize();

    expect(onBootstrapPassword).not.toHaveBeenCalled();
    expect((await reloaded.login('test-admin', 'initial-test-password')).session.username).toBe('test-admin');
  });
});

it('never falls back to JSON when the configured PostgreSQL authority is unavailable', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-auth-authority-'));
  const fileService = createAdminAuthService({ dataDir, ...TEST_ADMIN }); await fileService.initialize();
  const unavailable = { connect: async () => { throw new Error('database unavailable'); } } as any;
  const service = createAdminAuthService({ dataDir, pool: unavailable, ...TEST_ADMIN });
  await expect(service.initialize()).rejects.toThrow('database unavailable');
  await expect(service.login('test-admin', 'initial-test-password')).rejects.toThrow('not initialized');
});
