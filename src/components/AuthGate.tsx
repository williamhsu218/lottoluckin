import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Dices, KeyRound, LoaderCircle, LockKeyhole, LogOut, ShieldCheck, UserRound } from 'lucide-react';

type AdminSession = {
  authenticated: true;
  username: string;
  mustChangePassword: boolean;
};

type AdminAuthContextValue = {
  session: AdminSession;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `请求失败 (${response.status})`);
  return body;
}

export function useAdminAuth() {
  const context = useContext(AdminAuthContext);
  if (!context) throw new Error('useAdminAuth must be used inside AuthGate');
  return context;
}

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="app-bg relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-[var(--bg-main)] px-4 py-8 text-[var(--text-main)]">
      <div
        className="absolute inset-0 bg-cover bg-center opacity-25 dark:opacity-20"
        style={{ backgroundImage: "url('/assets/lottoluck-probability-field.webp')" }}
        aria-hidden="true"
      />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(220,38,38,0.16),transparent_42%),linear-gradient(180deg,transparent,var(--bg-main))]" aria-hidden="true" />
      <div className="relative z-[1] w-full max-w-[440px]">{children}</div>
    </div>
  );
}

function LoginPanel({ onLogin }: { onLogin: (username: string, password: string) => Promise<void> }) {
  const [username, setUsername] = useState('willhsu');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await onLogin(username, password);
      setPassword('');
    } catch (submitError: any) {
      setError(submitError.message || '登录失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <form onSubmit={submit} className="glass-panel rounded-[28px] p-6 shadow-[var(--shadow-panel)] sm:p-8">
        <div className="mb-8">
          <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#cf2735,#e44854)] text-white shadow-lg shadow-red-500/20">
            <Dices className="h-6 w-6" />
          </div>
          <div className="text-xs font-black uppercase tracking-[0.24em] text-red-500">LottoLuck Admin</div>
          <h1 className="mt-2 text-3xl font-black tracking-tight">登录管理工作台</h1>
          <p className="mt-3 text-sm leading-6 text-[var(--text-muted)]">登录后才能访问号码推演、历史数据和服务配置。</p>
        </div>

        <div className="space-y-4">
          <label className="block">
            <span className="mb-2 block text-xs font-bold text-[var(--text-muted)]">管理员账号</span>
            <span className="auth-login-field flex items-center gap-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-input)] px-4">
              <UserRound className="h-4 w-4 text-[var(--text-disabled)]" />
              <input className="h-12 min-w-0 flex-1 bg-transparent text-sm" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" />
            </span>
          </label>
          <label className="block">
            <span className="mb-2 block text-xs font-bold text-[var(--text-muted)]">密码</span>
            <span className="auth-login-field flex items-center gap-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-input)] px-4">
              <LockKeyhole className="h-4 w-4 text-[var(--text-disabled)]" />
              <input className="h-12 min-w-0 flex-1 bg-transparent text-sm" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" autoFocus />
            </span>
          </label>
        </div>

        {error && <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300">{error}</div>}

        <button type="submit" disabled={submitting || !username || !password} className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[linear-gradient(135deg,#cf2735,#e44854)] text-sm font-black text-white shadow-lg shadow-red-500/20 transition-all hover:translate-y-[-1px] disabled:cursor-not-allowed disabled:opacity-60">
          {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
          {submitting ? '正在登录' : '进入工作台'}
        </button>
        <p className="mt-3 text-center text-[11px] leading-5 text-[var(--text-disabled)]">登录状态将通过安全 Cookie 保留 7 天</p>
      </form>
    </AuthShell>
  );
}

function ChangePasswordPanel({ username, onChange, onLogout }: {
  username: string;
  onChange: (currentPassword: string, newPassword: string) => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onChange(currentPassword, newPassword);
    } catch (submitError: any) {
      setError(submitError.message || '密码修改失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <form onSubmit={submit} className="glass-panel rounded-[28px] p-6 shadow-[var(--shadow-panel)] sm:p-8">
        <div className="mb-7 flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-600">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <div className="text-xs font-bold text-amber-600">首次登录安全设置</div>
            <h1 className="mt-1 text-2xl font-black">修改默认密码</h1>
            <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">账号 {username} 正在使用初始密码。设置至少 8 个字符的新密码后继续。</p>
          </div>
        </div>

        <div className="space-y-3">
          {[
            ['当前密码', currentPassword, setCurrentPassword, 'current-password'],
            ['新密码', newPassword, setNewPassword, 'new-password'],
            ['确认新密码', confirmPassword, setConfirmPassword, 'new-password'],
          ].map(([label, value, setter, autoComplete]) => (
            <label className="block" key={String(label)}>
              <span className="mb-1.5 block text-xs font-bold text-[var(--text-muted)]">{label as string}</span>
              <input
                className="h-11 w-full rounded-xl border border-[var(--border-card)] bg-[var(--bg-input)] px-4 text-sm outline-none focus:border-amber-500/60"
                type="password"
                value={value as string}
                onChange={event => (setter as (value: string) => void)(event.target.value)}
                autoComplete={autoComplete as string}
              />
            </label>
          ))}
        </div>

        {error && <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300">{error}</div>}

        <button type="submit" disabled={submitting || !currentPassword || newPassword.length < 8 || !confirmPassword} className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 text-sm font-black text-slate-950 transition-all hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50">
          {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          {submitting ? '正在保存' : '保存新密码并继续'}
        </button>
        <button type="button" onClick={onLogout} className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
          <LogOut className="h-4 w-4" /> 退出登录
        </button>
      </form>
    </AuthShell>
  );
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const refreshSession = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await fetch('/api/auth/session', { cache: 'no-store' });
      const body = await readJson(response);
      setSession(body.authenticated ? body as AdminSession : null);
    } catch (error: any) {
      setSession(null);
      setLoadError(error.message || '无法连接服务端');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshSession();
  }, []);

  const login = async (username: string, password: string) => {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    setSession(await readJson(response) as AdminSession);
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    const response = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const body = await readJson(response);
    setSession({ authenticated: true, username: body.username, mustChangePassword: body.mustChangePassword });
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setSession(null);
  };

  if (loading) {
    return <AuthShell><div className="glass-panel flex items-center justify-center gap-3 rounded-[24px] p-8 text-sm font-bold"><LoaderCircle className="h-5 w-5 animate-spin text-red-500" /> 正在确认登录状态</div></AuthShell>;
  }

  if (!session) {
    return <><LoginPanel onLogin={login} />{loadError && <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-lg">{loadError}</div>}</>;
  }

  if (session.mustChangePassword) {
    return <ChangePasswordPanel username={session.username} onChange={changePassword} onLogout={logout} />;
  }

  return (
    <AdminAuthContext.Provider value={{ session, changePassword, logout }}>
      {children}
    </AdminAuthContext.Provider>
  );
}
