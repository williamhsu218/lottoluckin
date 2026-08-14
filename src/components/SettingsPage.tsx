import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Database,
  KeyRound,
  LoaderCircle,
  LogOut,
  Palette,
  PlugZap,
  Save,
  ServerCog,
  ShieldCheck,
} from 'lucide-react';
import { useAdminAuth } from './AuthGate';

export type Theme = 'light' | 'dark' | 'system';

type SettingsSection = 'llm' | 'account' | 'data';

interface SettingsPageProps {
  theme: Theme;
  historyApiUrl: string;
  onThemeChange: (theme: Theme) => void;
  onSaveHistoryApi: (url: string) => void;
  onBack: () => void;
}

const sections: Array<{ id: SettingsSection; label: string; detail: string; icon: typeof ServerCog }> = [
  { id: 'llm', label: 'AI 模型', detail: 'LLM 服务与测试', icon: ServerCog },
  { id: 'account', label: '外观与安全', detail: '主题与管理员', icon: Palette },
  { id: 'data', label: '数据源', detail: '开奖接口与本地记录', icon: Database },
];

async function readJson(response: Response) {
  return response.json().catch(() => ({}));
}

export default function SettingsPage({
  theme,
  historyApiUrl,
  onThemeChange,
  onSaveHistoryApi,
  onBack,
}: SettingsPageProps) {
  const { session, changePassword, logout } = useAdminAuth();
  const [section, setSection] = useState<SettingsSection>('llm');

  const [llmApiUrl, setLlmApiUrl] = useState('');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmModelName, setLlmModelName] = useState('');
  const [llmHasApiKey, setLlmHasApiKey] = useState(false);
  const [llmLoading, setLlmLoading] = useState(true);
  const [llmSaving, setLlmSaving] = useState(false);
  const [llmTesting, setLlmTesting] = useState(false);
  const [llmMessage, setLlmMessage] = useState('');
  const [llmMessageIsError, setLlmMessageIsError] = useState(false);

  const [currentAdminPassword, setCurrentAdminPassword] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordMessageIsError, setPasswordMessageIsError] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [historyUrlDraft, setHistoryUrlDraft] = useState(historyApiUrl);
  const [historyMessage, setHistoryMessage] = useState('');

  const saveLlm = async () => {
    setLlmSaving(true);
    setLlmMessage('');
    try {
      const response = await fetch('/api/settings/llm', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiUrl: llmApiUrl, apiKey: llmApiKey, modelName: llmModelName }),
      });
      const body = await readJson(response);
      if (!response.ok) throw new Error(body.error || `保存失败 (${response.status})`);
      setLlmHasApiKey(Boolean(body.hasApiKey));
      setLlmApiKey('');
      setLlmMessage('LLM 配置已保存并立即生效');
      setLlmMessageIsError(false);
    } catch (error: any) {
      setLlmMessage(error.message || 'LLM 配置保存失败');
      setLlmMessageIsError(true);
    } finally {
      setLlmSaving(false);
    }
  };

  const clearLlm = async () => {
    setLlmSaving(true);
    setLlmMessage('');
    try {
      const response = await fetch('/api/settings/llm', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiUrl: '', modelName: '', clearApiKey: true }),
      });
      const body = await readJson(response);
      if (!response.ok) throw new Error(body.error || `清除失败 (${response.status})`);
      setLlmApiUrl('');
      setLlmApiKey('');
      setLlmModelName('');
      setLlmHasApiKey(false);
      setLlmMessage('LLM 配置已清除');
      setLlmMessageIsError(false);
    } catch (error: any) {
      setLlmMessage(error.message || 'LLM 配置清除失败');
      setLlmMessageIsError(true);
    } finally {
      setLlmSaving(false);
    }
  };

  const testLlm = async () => {
    setLlmTesting(true);
    setLlmMessage('');
    try {
      const response = await fetch('/api/settings/llm/test', { method: 'POST' });
      const body = await readJson(response);
      if (!response.ok) throw new Error(body.error || `测试失败 (${response.status})`);
      setLlmMessage(body.message || 'LLM 连接成功');
      setLlmMessageIsError(false);
    } catch (error: any) {
      setLlmMessage(error.message || 'LLM 连接测试失败');
      setLlmMessageIsError(true);
    } finally {
      setLlmTesting(false);
    }
  };

  const updateAdminPassword = async () => {
    if (newAdminPassword !== confirmAdminPassword) {
      setPasswordMessage('两次输入的新密码不一致');
      setPasswordMessageIsError(true);
      return;
    }
    setPasswordSaving(true);
    setPasswordMessage('');
    try {
      await changePassword(currentAdminPassword, newAdminPassword);
      setCurrentAdminPassword('');
      setNewAdminPassword('');
      setConfirmAdminPassword('');
      setPasswordMessage('管理员密码已更新');
      setPasswordMessageIsError(false);
    } catch (error: any) {
      setPasswordMessage(error.message || '密码修改失败');
      setPasswordMessageIsError(true);
    } finally {
      setPasswordSaving(false);
    }
  };

  const saveHistorySource = () => {
    onSaveHistoryApi(historyUrlDraft.trim());
    setHistoryMessage('历史数据接口已保存');
  };

  const message = (value: string, isError: boolean) => value ? (
    <div role="status" className={`rounded-xl border px-3 py-2 text-xs ${isError ? 'border-red-500/20 bg-red-500/8 text-red-600' : 'border-emerald-500/20 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'}`}>
      {value}
    </div>
  ) : null;

  return (
    <div className="app-bg min-h-[100dvh] bg-[var(--bg-main)] text-[var(--text-main)]">
      <div className="mx-auto w-full max-w-[1240px] px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        <header className="glass-panel flex flex-col gap-4 rounded-[26px] px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div className="flex items-center gap-4">
            <button type="button" onClick={onBack} className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-card)] bg-[var(--surface-soft)] text-[var(--text-muted)] transition hover:text-[var(--text-main)]" aria-label="返回工作台">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-600">LottoLuck</p>
              <h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">设置中心</h1>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start rounded-full border border-[var(--border-card)] bg-[var(--surface-soft)] px-3 py-2 text-xs font-bold text-[var(--text-muted)] sm:self-auto">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            管理员 {session.username}
          </div>
        </header>

        <div className="mt-5 grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)] lg:items-start">
          <nav className="glass-panel rounded-[24px] p-2" aria-label="设置分类">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {sections.map(item => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button key={item.id} type="button" onClick={() => setSection(item.id)} className={`flex min-h-[68px] items-center gap-3 rounded-[18px] px-3 text-left transition ${active ? 'border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]'}`}>
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${active ? 'bg-emerald-500/14' : 'bg-[var(--surface-soft)]'}`}><Icon className="h-4 w-4" /></span>
                    <span className="min-w-0"><strong className="block text-sm">{item.label}</strong><span className="hidden text-[11px] opacity-70 sm:block">{item.detail}</span></span>
                  </button>
                );
              })}
            </div>
          </nav>

          <main className="glass-panel min-h-[620px] rounded-[28px] p-5 sm:p-7 lg:p-8">
            {section === 'llm' && (
              <div className="animate-fade-in space-y-7">
                <div><h2 className="text-xl font-black">AI 模型</h2><p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">配置 OpenAI-compatible 接口。密钥只保存在 Docker 数据目录，前端不会读取或回显。</p></div>
                <section className="rounded-[22px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-3"><h3 className="font-black">LLM 服务</h3><span className={`rounded-full px-3 py-1 text-xs font-bold ${llmApiUrl && llmModelName ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'}`}>{llmApiUrl && llmModelName ? (llmHasApiKey ? '已配置 · 有密钥' : '已配置 · 无密钥') : '未配置'}</span></div>
                  {llmLoading ? <div className="mt-5 flex items-center gap-2 text-sm text-[var(--text-muted)]"><LoaderCircle className="h-4 w-4 animate-spin" /> 正在读取配置</div> : (
                    <div className="mt-5 grid gap-4">
                      <label className="grid gap-1.5"><span className="text-xs font-bold text-[var(--text-muted)]">API Base URL 或完整 Chat Completions URL</span><input type="url" value={llmApiUrl} onChange={event => setLlmApiUrl(event.target.value)} placeholder="https://api.example.com/v1" className="settings-input" /></label>
                      <label className="grid gap-1.5"><span className="text-xs font-bold text-[var(--text-muted)]">模型名称</span><input type="text" value={llmModelName} onChange={event => setLlmModelName(event.target.value)} placeholder="例如 deepseek-chat" className="settings-input" /></label>
                      <label className="grid gap-1.5"><span className="text-xs font-bold text-[var(--text-muted)]">API Key</span><input type="password" value={llmApiKey} onChange={event => setLlmApiKey(event.target.value)} placeholder={llmHasApiKey ? '已保存；留空保持不变' : '输入 API Key'} autoComplete="new-password" className="settings-input" /></label>
                      <p className="rounded-xl border border-violet-500/15 bg-violet-500/8 px-3 py-2 text-xs leading-5 text-[var(--text-muted)]">如果填写 Base URL，系统会自动追加 <code>/chat/completions</code>。连接测试会由 Docker 服务发起一个极小的真实请求。</p>
                      {message(llmMessage, llmMessageIsError)}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={saveLlm} disabled={llmSaving || !llmApiUrl || !llmModelName} className="settings-primary"><Save className="h-4 w-4" />{llmSaving ? '保存中' : '保存配置'}</button>
                        <button type="button" onClick={testLlm} disabled={llmTesting || !llmApiUrl || !llmModelName} className="settings-secondary"><PlugZap className="h-4 w-4" />{llmTesting ? '测试中' : '测试连接'}</button>
                        {(llmApiUrl || llmHasApiKey) && <button type="button" onClick={clearLlm} disabled={llmSaving} className="settings-danger">清除配置</button>}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {section === 'account' && (
              <div className="animate-fade-in space-y-7">
                <div><h2 className="text-xl font-black">外观与安全</h2><p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">管理当前浏览器主题与工作台管理员账号。</p></div>
                <section className="rounded-[22px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4 sm:p-5">
                  <h3 className="font-black">主题偏好</h3>
                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-input)] p-1.5">
                    {(['light', 'dark', 'system'] as Theme[]).map(value => <button key={value} type="button" onClick={() => onThemeChange(value)} className={`rounded-xl px-3 py-2.5 text-sm font-bold transition ${theme === value ? 'bg-[var(--bg-card)] text-[var(--text-main)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}>{value === 'light' ? '浅色' : value === 'dark' ? '深色' : '跟随系统'}</button>)}
                  </div>
                </section>
                <section className="rounded-[22px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4 sm:p-5">
                  <div className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-emerald-600" /><h3 className="font-black">修改管理员密码</h3></div>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <label className="grid gap-1.5 sm:col-span-2"><span className="text-xs font-bold text-[var(--text-muted)]">当前密码</span><input type="password" value={currentAdminPassword} onChange={event => setCurrentAdminPassword(event.target.value)} autoComplete="current-password" className="settings-input" /></label>
                    <label className="grid gap-1.5"><span className="text-xs font-bold text-[var(--text-muted)]">新密码</span><input type="password" value={newAdminPassword} onChange={event => setNewAdminPassword(event.target.value)} autoComplete="new-password" placeholder="至少 8 个字符" className="settings-input" /></label>
                    <label className="grid gap-1.5"><span className="text-xs font-bold text-[var(--text-muted)]">确认新密码</span><input type="password" value={confirmAdminPassword} onChange={event => setConfirmAdminPassword(event.target.value)} autoComplete="new-password" className="settings-input" /></label>
                  </div>
                  <div className="mt-4 space-y-3">{message(passwordMessage, passwordMessageIsError)}<div className="flex flex-wrap gap-2"><button type="button" onClick={updateAdminPassword} disabled={passwordSaving || !currentAdminPassword || newAdminPassword.length < 8 || !confirmAdminPassword} className="settings-primary"><KeyRound className="h-4 w-4" />{passwordSaving ? '更新中' : '修改密码'}</button><button type="button" onClick={() => void logout()} className="settings-danger"><LogOut className="h-4 w-4" />退出工作台</button></div></div>
                </section>
              </div>
            )}

            {section === 'data' && (
              <div className="animate-fade-in space-y-7">
                <div><h2 className="text-xl font-black">数据源</h2><p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">只在官方开奖接口受网络限制时配置备用地址。</p></div>
                <section className="rounded-[22px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4 sm:p-5">
                  <h3 className="font-black">自定义历史开奖接口</h3>
                  <div className="mt-5 grid gap-4"><label className="grid gap-1.5"><span className="text-xs font-bold text-[var(--text-muted)]">接口 URL（选填）</span><input type="url" value={historyUrlDraft} onChange={event => setHistoryUrlDraft(event.target.value)} placeholder="https://..." className="settings-input" /></label>{message(historyMessage, false)}<button type="button" onClick={saveHistorySource} className="settings-primary w-fit"><Save className="h-4 w-4" />保存数据源</button></div>
                </section>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
