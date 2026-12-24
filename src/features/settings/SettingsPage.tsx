import RuntimeStatus from './RuntimeStatus';
import DataSettings from './DataSettings';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  KeyRound,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Target,
  Upload,
} from 'lucide-react';
import { useAdminAuth } from '../../components/common/AuthGate';
import { PACKAGES } from '../../shared/lottery';
import { type UserPreferences } from '../../shared/user-preferences';

export type Theme = 'light' | 'dark' | 'system';

export type SettingsSection = 'generation' | 'backtest' | 'data' | 'account';

interface SettingsPageProps {
  theme: Theme;
  historyApiUrl: string;
  onThemeChange: (theme: Theme) => void;
  onSaveHistoryApi: (url: string) => void;
  onBack: () => void;
  preferences: UserPreferences;
  onSavePreferences: (prefs: UserPreferences) => Promise<void>;
}

const sections: Array<{ id: SettingsSection; label: string; detail: string; icon: typeof Sliders }> = [
  { id: 'generation', label: '推演偏好', detail: '默认套票与算法', icon: Sliders },
  { id: 'backtest', label: '回测设置', detail: '历史跨度与大奖阈值', icon: Target },
  { id: 'data', label: '数据管理', detail: '官方开奖库与备份', icon: Database },
  { id: 'account', label: '外观与安全', detail: '主题偏好与管理员', icon: ShieldCheck },
];

export default function SettingsPage({
  theme,
  historyApiUrl,
  onThemeChange,
  onSaveHistoryApi,
  onBack,
  preferences,
  onSavePreferences,
}: SettingsPageProps) {
  const { session, changePassword, logout } = useAdminAuth();
  const [section, setSection] = useState<SettingsSection>('generation');

  // 用户偏好设置状态
  const [prefs, setPrefs] = useState<UserPreferences>(preferences);
  const [prefsSavedMessage, setPrefsSavedMessage] = useState('');
  const [prefsMessageIsError, setPrefsMessageIsError] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const prefsMessageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setPrefs(preferences);
  }, [preferences]);

  useEffect(() => () => {
    if (prefsMessageTimer.current !== null) clearTimeout(prefsMessageTimer.current);
  }, []);

  // 密码修改状态
  const [currentAdminPassword, setCurrentAdminPassword] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordMessageIsError, setPasswordMessageIsError] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const showPrefsMessage = (message: string, isError: boolean) => {
    setPrefsSavedMessage(message);
    setPrefsMessageIsError(isError);
    if (prefsMessageTimer.current !== null) clearTimeout(prefsMessageTimer.current);
    prefsMessageTimer.current = setTimeout(() => setPrefsSavedMessage(''), isError ? 4000 : 2200);
  };

  const updatePreference = async <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    if (prefsSaving) return;
    const updated = { ...prefs, [key]: value };
    setPrefsSaving(true);
    try {
      await onSavePreferences(updated);
      setPrefs(updated);
      showPrefsMessage('已同步至服务器', false);
    } catch (error) {
      showPrefsMessage(`未能保存：${error instanceof Error ? error.message : '请稍后重试'}`, true);
    } finally {
      setPrefsSaving(false);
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
      setPasswordMessage('管理员密码已成功更新');
      setPasswordMessageIsError(false);
    } catch (error: any) {
      setPasswordMessage(error.message || '密码修改失败');
      setPasswordMessageIsError(true);
    } finally {
      setPasswordSaving(false);
    }
  };


  return (
    <div className="settings-page app-bg min-h-[100dvh] bg-[var(--bg-main)] text-[var(--text-main)]">
      <div className="mx-auto w-full max-w-[1240px] px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        {/* 顶部标题栏 */}
        <header className="settings-page-toolbar glass-panel flex flex-col gap-3 rounded-lg px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] text-[var(--text-muted)] transition-all hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)] lg:hidden"
              aria-label="返回工作台"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-red-700 dark:text-red-400">LottoLuck</span>
                {prefsSavedMessage && (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-bold ${
                    prefsMessageIsError
                      ? 'bg-red-500/10 text-red-700 dark:text-red-400'
                      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  }`}>
                    {!prefsMessageIsError && <Check className="h-3 w-3" />}
                    <span role={prefsMessageIsError ? 'alert' : 'status'}>{prefsSavedMessage}</span>
                  </span>
                )}
              </div>
              <h1 className="mt-1 text-2xl font-bold tracking-tight">系统与功能设置</h1>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start rounded-full border border-[var(--border-card)] bg-[var(--surface-soft)] px-3.5 py-1.5 text-sm font-bold text-[var(--text-muted)] sm:self-auto">
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            <span>管理员: <strong className="text-[var(--text-main)]">{session.username}</strong></span>
          </div>
        </header>

        {/* 主内容双列布局 */}
        <div className="mt-5 grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)] lg:items-start">
          <label className="settings-mobile-category">设置分类
            <select value={section} onChange={e => setSection(e.target.value as SettingsSection)}>
              {sections.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          {/* 左侧导航栏 */}
          <nav className="settings-desktop-categories glass-panel rounded-lg p-2" aria-label="设置分类">
            <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-1">
              {sections.map(item => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[64px] items-center gap-3 rounded-lg px-3.5 text-left transition-all ${
                      active
                        ? 'border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300 '
                        : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${active ? 'bg-red-500/15 text-red-700 dark:text-red-400' : 'bg-[var(--surface-soft)] text-[var(--text-muted)]'}`}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <strong className="block text-sm font-bold">{item.label}</strong>
                      <span className="hidden text-sm opacity-75 sm:block">{item.detail}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* 右侧设置主面板 */}
          <main className="glass-panel min-h-[620px] rounded-lg p-5 sm:p-7 lg:p-8">
            {/* 1. 推演偏好 */}
            {section === 'generation' && (
              <div className=" space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-[var(--text-main)]">推演工作台偏好</h2>
                  <p className="mt-1 text-sm text-[var(--text-muted)] leading-relaxed">
                    已同步至服务器并缓存于当前浏览器，跨设备登录自动生效。默认套票与算法用于下次打开页面时的新票，不修改当前已保存票面；票面辅助与复制偏好即时生效。
                  </p>
                </div>

                {/* 默认套票 */}
                <fieldset disabled={prefsSaving} className="m-0 min-w-0 space-y-6 border-0 p-0">
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-main)]">默认选中的投注结构</h3>
                      <p className="mt-1 text-sm text-[var(--text-muted)]">进入工作台时默认选取的预算套票类型</p>
                    </div>
                    <span className="font-mono text-sm font-bold text-red-700 dark:text-red-400">
                      当前: {PACKAGES.find(p => p.id === prefs.defaultPackageId)?.name}
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {PACKAGES.map(p => {
                      const active = prefs.defaultPackageId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => updatePreference('defaultPackageId', p.id)}
                          aria-pressed={active}
                          className={`flex items-center justify-between rounded-xl border p-3 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            active
                              ? 'border-red-500/40 bg-red-500/8 text-[var(--text-main)]   '
                              : 'border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          <div>
                            <span className="block text-sm font-bold">{p.name}</span>
                            <span className="block text-sm opacity-75">{p.desc.split('，')[0]}</span>
                          </div>
                          <span className={`font-mono text-sm font-bold ${active ? 'text-red-700 dark:text-red-400' : 'text-[var(--text-muted)]'}`}>¥{p.price}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 默认算法模式 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-main)]">默认推演算法模式</h3>
                    <p className="mt-1 text-sm text-[var(--text-muted)]">打开页面或重置时默认启用的算号模式</p>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {[
                      { id: 'stats' as const, label: '联合覆盖 (推荐)', desc: '减少注间重叠 · 期望回报不变', icon: BarChart3 },
                      { id: 'iching' as const, label: '易经理数', desc: '起卦定种子 · 均匀随机选号', icon: Activity },
                      { id: 'random' as const, label: '随机漫步', desc: '独立均匀无偏纯随机分布', icon: Sparkles },
                    ].map(item => {
                      const Icon = item.icon;
                      const active = prefs.defaultGenMode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => updatePreference('defaultGenMode', item.id)}
                          aria-pressed={active}
                          className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            active
                              ? 'border-red-500/40 bg-red-500/8 text-[var(--text-main)]   '
                              : 'border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${active ? 'text-red-700 dark:text-red-400' : 'text-[var(--text-muted)]'}`} />
                          <div>
                            <strong className="block text-sm font-bold">{item.label}</strong>
                            <span className="mt-0.5 block text-sm opacity-75">{item.desc}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 辅助指标与打票偏好 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <h3 className="text-sm font-bold text-[var(--text-main)]">票面与复制格式偏好</h3>
                  <div className="mt-4 space-y-2.5">
                    <label className="flex items-center justify-between rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] p-3.5 cursor-pointer transition hover:border-[var(--border-strong)]">
                      <div>
                        <span className="block text-sm font-bold text-[var(--text-main)]">显示每注科学指标（和值 · 奇偶比）</span>
                        <span className="block text-sm text-[var(--text-muted)]">在每注号码右侧实时展示和值与奇偶比例胶囊</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={prefs.showMetricsBadge}
                        onChange={e => updatePreference('showMetricsBadge', e.target.checked)}
                        className="h-4 w-4 rounded text-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </label>

                    <label className="flex items-center justify-between rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] p-3.5 cursor-pointer transition hover:border-[var(--border-strong)]">
                      <div>
                        <span className="block text-sm font-bold text-[var(--text-main)]">复制打票格式附带时间与注数汇总</span>
                        <span className="block text-sm text-[var(--text-muted)]">一键复制时生成包含套票名称、总注数、预算金额与生成时间的标准抬头</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={prefs.copyFormatDetail}
                        onChange={e => updatePreference('copyFormatDetail', e.target.checked)}
                        className="h-4 w-4 rounded text-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </label>
                  </div>
                </section>
                </fieldset>
              </div>
            )}

            {/* 2. 回测设置 */}
            {section === 'backtest' && (
              <div className=" space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-[var(--text-main)]">自选回测参数设置</h2>
                  <p className="mt-1 text-sm text-[var(--text-muted)] leading-relaxed">
                    配置历史回测的时间跨度默认范围、大奖终止判定级别与追加偏好。
                  </p>
                </div>

                {/* 默认时间跨度 */}
                <fieldset disabled={prefsSaving} className="m-0 min-w-0 space-y-6 border-0 p-0">
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-main)]">默认历史回测时间跨度</h3>
                    <p className="mt-1 text-sm text-[var(--text-muted)]">进入自选回测页面时，初始选中的历史检验区间</p>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {[
                      { years: 1, label: '最近 1 年', desc: '约 150 期样本' },
                      { years: 3, label: '最近 3 年', desc: '约 450 期样本 (推荐)' },
                      { years: 5, label: '最近 5 年', desc: '约 750 期样本' },
                      { years: 0, label: '全部历史', desc: '2007 至今 (2900+ 期)' },
                    ].map(opt => {
                      const active = prefs.backtestDefaultYears === opt.years;
                      return (
                        <button
                          key={opt.years}
                          type="button"
                          onClick={() => updatePreference('backtestDefaultYears', opt.years)}
                          aria-pressed={active}
                          className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            active
                              ? 'border-red-500/40 bg-red-500/8 text-[var(--text-main)]   '
                              : 'border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          <strong className="text-sm font-bold">{opt.label}</strong>
                          <span className="mt-1 text-sm opacity-75">{opt.desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 大奖判定与追加 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <h3 className="text-sm font-bold text-[var(--text-main)]">大奖终止判定与追加偏好</h3>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    {/* 判定等级分段选择器 */}
                    <div className="rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] p-4">
                      <span className="block text-sm font-bold text-[var(--text-main)]">大奖等待终止阈值</span>
                      <span className="mt-1 block text-sm text-[var(--text-muted)]">回测时计算“等待多少期中出大奖”的判定等级</span>
                      <div className="mt-3 flex rounded-xl border border-[var(--border-card)] bg-[var(--bg-main)] p-1">
                        <button
                          type="button"
                          onClick={() => updatePreference('backtestMajorPrizeThreshold', 1)}
                          aria-pressed={prefs.backtestMajorPrizeThreshold === 1}
                          className={`flex-1 rounded-lg py-1.5 text-sm transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            prefs.backtestMajorPrizeThreshold === 1
                              ? 'border border-[var(--border-card)] bg-[var(--surface-soft)] font-bold text-[var(--text-main)] '
                              : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          仅一等奖 (5+2)
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePreference('backtestMajorPrizeThreshold', 2)}
                          aria-pressed={prefs.backtestMajorPrizeThreshold === 2}
                          className={`flex-1 rounded-lg py-1.5 text-sm transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            prefs.backtestMajorPrizeThreshold === 2
                              ? 'border border-[var(--border-card)] bg-[var(--surface-soft)] font-bold text-[var(--text-main)] '
                              : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          一/二等奖 (5+2 或 5+1)
                        </button>
                      </div>
                    </div>

                    {/* 追加投注分段选择器 */}
                    <div className="rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] p-4">
                      <span className="block text-sm font-bold text-[var(--text-main)]">默认追加投注</span>
                      <span className="mt-1 block text-sm text-[var(--text-muted)]">回测收益计算时是否默认开启大乐透追加投注（每注+¥1）</span>
                      <div className="mt-3 flex rounded-xl border border-[var(--border-card)] bg-[var(--bg-main)] p-1">
                        <button
                          type="button"
                          onClick={() => updatePreference('backtestDefaultAdditional', false)}
                          aria-pressed={!prefs.backtestDefaultAdditional}
                          className={`flex-1 rounded-lg py-1.5 text-sm transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            !prefs.backtestDefaultAdditional
                              ? 'border border-[var(--border-card)] bg-[var(--surface-soft)] font-bold text-[var(--text-main)] '
                              : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          普通投注 (¥2/注)
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePreference('backtestDefaultAdditional', true)}
                          aria-pressed={prefs.backtestDefaultAdditional}
                          className={`flex-1 rounded-lg py-1.5 text-sm transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                            prefs.backtestDefaultAdditional
                              ? 'border border-[var(--border-card)] bg-[var(--surface-soft)] font-bold text-[var(--text-main)] '
                              : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          追加投注 (¥3/注)
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
                </fieldset>
              </div>
            )}

            {/* 3. 数据管理 */}
            {section === 'data' && <DataSettings historyApiUrl={historyApiUrl} onSaveHistoryApi={onSaveHistoryApi} />}


            {/* 4. 外观与安全 */}
            {section === 'account' && (
              <div className=" space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-[var(--text-main)]">外观与账户安全</h2>
                  <p className="mt-1 text-sm text-[var(--text-muted)] leading-relaxed">
                    管理界面色彩主题、修改管理员安全密码，并查看系统服务运行状态。
                  </p>
                </div>

                {/* 主题选择 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <h3 className="text-sm font-bold text-[var(--text-main)]">主题外观</h3>
                  <div className="mt-4 grid grid-cols-3 gap-2.5">
                    {[
                      { id: 'light', label: '浅色透气白', icon: Sun },
                      { id: 'dark', label: '深色黑曜石', icon: Moon },
                      { id: 'system', label: '跟随系统', icon: Palette },
                    ].map(item => {
                      const Icon = item.icon;
                      const active = theme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onThemeChange(item.id as Theme)}
                          aria-pressed={active}
                          className={`flex flex-col items-center justify-center gap-2 rounded-xl border p-3.5 transition-all ${
                            active
                              ? 'border-red-500/40 bg-red-500/8 text-[var(--text-main)]   '
                              : 'border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          <Icon className={`h-4 w-4 ${active ? 'text-red-700 dark:text-red-400' : 'text-[var(--text-muted)]'}`} />
                          <span className="text-sm font-bold">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 修改密码 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-[var(--text-main)]" />
                    <h3 className="text-sm font-bold text-[var(--text-main)]">修改管理员密码</h3>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1 sm:col-span-2">
                      <span className="text-sm font-medium text-[var(--text-muted)]">当前密码</span>
                      <input
                        type="password"
                        value={currentAdminPassword}
                        onChange={e => setCurrentAdminPassword(e.target.value)}
                        autoComplete="current-password"
                        className="settings-input h-9"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-sm font-medium text-[var(--text-muted)]">新密码 (至少8位)</span>
                      <input
                        type="password"
                        value={newAdminPassword}
                        onChange={e => setNewAdminPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="输入新密码"
                        className="settings-input h-9"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-sm font-medium text-[var(--text-muted)]">确认新密码</span>
                      <input
                        type="password"
                        value={confirmAdminPassword}
                        onChange={e => setConfirmAdminPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="再次确认新密码"
                        className="settings-input h-9"
                      />
                    </label>
                  </div>

                  {passwordMessage && (
                    <div className={`mt-3 rounded-xl border p-2.5 text-sm ${
                      passwordMessageIsError
                        ? 'border-red-500/20 bg-red-500/10 text-red-700'
                        : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}>
                      {passwordMessage}
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={updateAdminPassword}
                      disabled={passwordSaving || !currentAdminPassword || newAdminPassword.length < 8 || !confirmAdminPassword}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-4 text-sm font-bold text-white  transition-all hover:bg-red-700 active:scale-[0.98] disabled:opacity-50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>{passwordSaving ? '正在更新...' : '更新密码'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { void logout().catch(error => { setPasswordMessage(error.message || '退出失败，请重试'); setPasswordMessageIsError(true); }); }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-500/25 bg-red-500/8 px-4 text-sm font-medium text-red-700 transition-all hover:bg-red-500/15 active:scale-[0.98]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>退出工作台登录</span>
                    </button>
                  </div>
                </section>

                <RuntimeStatus />
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
