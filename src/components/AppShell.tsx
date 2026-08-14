import { BarChart3, BookOpenText, Cloud, CloudOff, Dices, FlaskConical, LayoutDashboard, Settings } from 'lucide-react';
import type { ReactNode } from 'react';

export type AppPage = 'workbench' | 'backtest' | 'history' | 'settings';

type AppShellProps = {
  activePage: AppPage;
  syncLabel: string;
  syncReady: boolean;
  children: ReactNode;
  onNavigate: (page: AppPage) => void;
  onOpenTrends: () => void;
};

const navigation = [
  { id: 'workbench' as const, label: '推演工作台', icon: LayoutDashboard },
  { id: 'backtest' as const, label: '自选回测', icon: FlaskConical },
  { id: 'history' as const, label: '历史账本', icon: BookOpenText },
  { id: 'trends' as const, label: '走势分析', icon: BarChart3 },
  { id: 'settings' as const, label: '系统设置', icon: Settings },
];

export default function AppShell({
  activePage,
  syncLabel,
  syncReady,
  children,
  onNavigate,
  onOpenTrends,
}: AppShellProps) {
  const activate = (id: 'workbench' | 'backtest' | 'history' | 'trends' | 'settings') => {
    if (id === 'trends') onOpenTrends();
    else onNavigate(id);
  };

  return (
    <div className="app-shell min-h-[100dvh] bg-[var(--bg-main)] text-[var(--text-main)]">
      <aside className="app-sidebar">
        <button className="app-brand" onClick={() => onNavigate('workbench')} aria-label="返回推演工作台">
          <span className="app-brand-mark"><Dices className="h-5 w-5" /></span>
          <span>
            <strong>LottoLuck</strong>
            <small>大乐透智能工具</small>
          </span>
        </button>

        <nav className="app-navigation" aria-label="主导航">
          {navigation.map(item => {
            const Icon = item.icon;
            const selected = item.id === activePage;
            return (
              <button
                key={item.id}
                onClick={() => activate(item.id)}
                className={selected ? 'is-active' : ''}
                aria-current={selected ? 'page' : undefined}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="app-sidebar-status">
          {syncReady ? <Cloud className="h-5 w-5 text-emerald-400" /> : <CloudOff className="h-5 w-5 text-amber-300" />}
          <span>
            <strong>{syncLabel}</strong>
            <small>{syncReady ? '记录自动同步' : '当前记录保存在本机'}</small>
          </span>
        </div>
      </aside>

      <div className="app-main">{children}</div>

      <nav className="app-mobile-nav" aria-label="移动端主导航">
        {navigation.map(item => {
          const Icon = item.icon;
          const selected = item.id === activePage;
          return (
            <button
              key={item.id}
              onClick={() => activate(item.id)}
              className={selected ? 'is-active' : ''}
              aria-current={selected ? 'page' : undefined}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label.replace('工作台', '').replace('系统', '')}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
