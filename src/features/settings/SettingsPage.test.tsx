// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from './SettingsPage';
import { DEFAULT_USER_PREFERENCES, type UserPreferences } from '../../shared/user-preferences';

vi.mock('../../components/common/AuthGate', () => ({
  useAdminAuth: () => ({
    session: { username: 'admin', mustChangePassword: false },
    changePassword: vi.fn(),
    logout: vi.fn(async () => {}),
  }),
}));
vi.mock('./DataSettings', () => ({ default: () => null }));
vi.mock('./RuntimeStatus', () => ({ default: () => null }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('SettingsPage preference sync', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it('shows server sync copy and confirms successful preference save', async () => {
    const onSavePreferences = vi.fn(async (_next: UserPreferences) => {});
    await act(async () => {
      root.render(
        <SettingsPage
          theme="light"
          historyApiUrl=""
          onThemeChange={() => {}}
          onSaveHistoryApi={() => {}}
          onBack={() => {}}
          preferences={DEFAULT_USER_PREFERENCES}
          onSavePreferences={onSavePreferences}
        />,
      );
    });

    expect(host.textContent).toContain('已同步至服务器并缓存于当前浏览器，跨设备登录自动生效');
    expect(host.textContent).not.toContain('保存在此浏览器');

    const randomBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('随机漫步'));
    expect(randomBtn).toBeDefined();
    await act(async () => {
      randomBtn!.click();
    });

    expect(onSavePreferences).toHaveBeenCalledWith({
      ...DEFAULT_USER_PREFERENCES,
      defaultGenMode: 'random',
    });
    expect(host.querySelector('[role="status"]')?.textContent).toBe('已同步至服务器');
  });

  it('preserves previous preferences and displays an error when server sync fails', async () => {
    const onSavePreferences = vi.fn(async (_next: UserPreferences) => {
      throw new Error('服务器暂时不可用');
    });
    await act(async () => {
      root.render(
        <SettingsPage
          theme="light"
          historyApiUrl=""
          onThemeChange={() => {}}
          onSaveHistoryApi={() => {}}
          onBack={() => {}}
          preferences={DEFAULT_USER_PREFERENCES}
          onSavePreferences={onSavePreferences}
        />,
      );
    });

    const statsBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('联合覆盖 (推荐)'));
    const randomBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('随机漫步'));
    expect(statsBtn?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      randomBtn!.click();
    });

    expect(onSavePreferences).toHaveBeenCalledTimes(1);
    expect(statsBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(randomBtn?.getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('服务器暂时不可用');
    expect(host.textContent).not.toContain('已同步至服务器。');
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it('disables preference controls while saving and re-enables them after completion', async () => {
    let resolveSave!: () => void;
    const onSavePreferences = vi.fn(() => new Promise<void>(resolve => { resolveSave = resolve; }));
    await act(async () => {
      root.render(
        <SettingsPage
          theme="light"
          historyApiUrl=""
          onThemeChange={() => {}}
          onSaveHistoryApi={() => {}}
          onBack={() => {}}
          preferences={DEFAULT_USER_PREFERENCES}
          onSavePreferences={onSavePreferences}
        />,
      );
    });

    const randomBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('随机漫步'))!;
    const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(randomBtn.matches(':disabled')).toBe(false);
    expect(checkbox.matches(':disabled')).toBe(false);

    await act(async () => {
      randomBtn.click();
    });

    expect(randomBtn.matches(':disabled')).toBe(true);
    expect(checkbox.matches(':disabled')).toBe(true);

    await act(async () => {
      resolveSave();
    });

    expect(randomBtn.matches(':disabled')).toBe(false);
    expect(checkbox.matches(':disabled')).toBe(false);
  });
});
