import { useEffect, useId, useState, type FormEvent, type JSX } from 'react';
import { CalendarOff, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { apiFetch } from '../../shared/api-client';
import { validateHolidayClosures, type HolidayClosureRange } from '../../shared/holiday-closures';
import type { TargetDrawContext } from '../../shared/target-draw';

type HolidayClosuresResponse = {
  closures: HolidayClosureRange[];
  isCustomized: boolean;
  updatedAt: string | null;
  targetPreview: TargetDrawContext | null;
};

export default function HolidayClosuresPanel({ refreshKey = 0 }: { refreshKey?: number }): JSX.Element {
  const formId = useId();
  const [closures, setClosures] = useState<HolidayClosureRange[]>([]);
  const [isCustomized, setIsCustomized] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [targetPreview, setTargetPreview] = useState<TargetDrawContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const [labelDraft, setLabelDraft] = useState('');
  const [startDateDraft, setStartDateDraft] = useState('');
  const [endDateDraft, setEndDateDraft] = useState('');

  const applyPayload = (payload: HolidayClosuresResponse) => {
    setClosures(Array.isArray(payload.closures) ? payload.closures : []);
    setIsCustomized(Boolean(payload.isCustomized));
    setUpdatedAt(payload.updatedAt ?? null);
    setTargetPreview(payload.targetPreview ?? null);
  };

  useEffect(() => {
    const controller = new AbortController();
    const loadClosures = async () => {
      setLoading(true);
      try {
        const res = await apiFetch('/api/data/holiday-closures', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error((body as { error?: string }).error || `休市日历读取失败 (${res.status})`);
        }
        applyPayload(body as HolidayClosuresResponse);
        setError('');
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : '休市日历读取失败');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void loadClosures();
    return () => controller.abort();
  }, [refreshKey]);

  const saveClosures = async (nextClosures: HolidayClosureRange[], successText: string): Promise<boolean> => {
    setError('');
    setStatusMessage('');

    let validated: HolidayClosureRange[];
    try {
      validated = validateHolidayClosures(nextClosures);
    } catch (err) {
      setError(err instanceof Error ? err.message : '休市日历格式无效');
      return false;
    }

    setSaving(true);
    try {
      const res = await apiFetch('/api/data/holiday-closures', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ closures: validated }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((body as { error?: string }).error || `保存休市日历失败 (${res.status})`);
      }
      applyPayload(body as HolidayClosuresResponse);
      setStatusMessage(successText);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存休市日历失败');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleAddClosure = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving || loading) return;

    const nextItem: HolidayClosureRange = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label: labelDraft.trim(),
      startDate: startDateDraft.trim(),
      endDate: endDateDraft.trim(),
      enabled: true,
      builtin: false,
    };

    const ok = await saveClosures([...closures, nextItem], `已添加休市区间「${nextItem.label}」`);
    if (ok) {
      setLabelDraft('');
      setStartDateDraft('');
      setEndDateDraft('');
    }
  };

  const handleToggleClosure = async (id: string) => {
    if (saving || loading) return;
    const target = closures.find(item => item.id === id);
    if (!target) return;
    const nextEnabled = !target.enabled;
    const nextClosures = closures.map(item => (item.id === id ? { ...item, enabled: nextEnabled } : item));
    await saveClosures(nextClosures, `${nextEnabled ? '已启用' : '已停用'}「${target.label}」`);
  };

  const handleDeleteClosure = async (id: string) => {
    if (saving || loading) return;
    const target = closures.find(item => item.id === id);
    if (!target) return;
    const nextClosures = closures.filter(item => item.id !== id);
    await saveClosures(nextClosures, `已删除「${target.label}」`);
  };

  const handleReset = async () => {
    if (saving || loading || !isCustomized) return;
    setError('');
    setStatusMessage('');
    setSaving(true);
    try {
      const res = await apiFetch('/api/data/holiday-closures/reset', {
        method: 'POST',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((body as { error?: string }).error || `恢复默认休市表失败 (${res.status})`);
      }
      applyPayload(body as HolidayClosuresResponse);
      setStatusMessage('已恢复默认法定休市日历');
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复默认休市表失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarOff className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[var(--text-main)]">法定与自定义休市日历</h3>
            {isCustomized && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                已自定义
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
            推演计算下一目标开奖日期时会自动顺延跳过启用的休市区间。
            {updatedAt ? ` 最近更新：${updatedAt.slice(0, 10)}` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={handleReset}
          disabled={saving || loading || !isCustomized}
          className="toolbar-button inline-flex shrink-0 items-center justify-center gap-1.5 px-3 text-xs disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
          <span>恢复默认休市表</span>
        </button>
      </div>

      {/* 下期推演目标预览 */}
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)] px-3 py-2.5 text-xs">
        {loading ? (
          <span className="text-[var(--text-muted)]">正在计算下期推演目标…</span>
        ) : targetPreview ? (
          <>
            <span className="text-[var(--text-muted)]">当前推演目标：</span>
            <strong className="font-mono font-semibold text-[var(--text-main)]">
              第 {targetPreview.targetDrawNum} 期 · {targetPreview.targetDrawDate}
            </strong>
            {targetPreview.skippedHolidayLabel && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                已自动跳过 {targetPreview.skippedHolidayLabel}
              </span>
            )}
          </>
        ) : (
          <span className="text-[var(--text-muted)]">暂无开奖基准期号，同步官方开奖后将自动推算目标期次。</span>
        )}
      </div>

      {/* 休市区间列表 */}
      <ul className="mt-3 space-y-2" aria-label="休市区间列表">
        {closures.map(item => (
          <li
            key={item.id}
            className="flex flex-col gap-2 rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
              <input
                id={`${formId}-toggle-${item.id}`}
                type="checkbox"
                checked={item.enabled}
                disabled={saving || loading}
                aria-label={`启用 ${item.label}`}
                onChange={() => { void handleToggleClosure(item.id); }}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-red-600 sm:mt-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label
                    htmlFor={`${formId}-toggle-${item.id}`}
                    className={`cursor-pointer text-xs font-medium break-words ${item.enabled ? 'text-[var(--text-main)]' : 'text-[var(--text-muted)] line-through'}`}
                  >
                    {item.label}
                  </label>
                  <span className="rounded border border-[var(--border-card)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                    {item.builtin ? '内置法定' : '自定义'}
                  </span>
                  {!item.enabled && (
                    <span className="rounded bg-zinc-500/10 px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      已停用
                    </span>
                  )}
                </div>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  {item.startDate} ~ {item.endDate}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => { void handleDeleteClosure(item.id); }}
              disabled={saving || loading}
              aria-label={`删除 ${item.label}`}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1 self-end rounded-lg border border-[var(--border-card)] px-2.5 text-xs text-[var(--text-muted)] transition-colors hover:border-red-500/40 hover:text-red-700 disabled:opacity-50 sm:self-center dark:hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>删除</span>
            </button>
          </li>
        ))}
        {!loading && closures.length === 0 && (
          <li className="rounded-lg border border-dashed border-[var(--border-card)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
            当前未配置任何休市区间。
          </li>
        )}
      </ul>

      {/* 新增自定义休市区间 */}
      <form onSubmit={handleAddClosure} noValidate aria-labelledby={`${formId}-add-heading`} className="mt-4 border-t border-[var(--border-card)] pt-4">
        <p id={`${formId}-add-heading`} className="text-xs font-medium text-[var(--text-main)]">
          添加自定义休市区间
        </p>
        <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="min-w-0">
            <label htmlFor={`${formId}-label`} className="mb-1 block text-[11px] text-[var(--text-muted)]">
              休市名称
            </label>
            <input
              id={`${formId}-label`}
              name="label"
              type="text"
              aria-label="休市名称"
              maxLength={60}
              value={labelDraft}
              disabled={saving || loading}
              onChange={e => {
                setLabelDraft(e.target.value);
                if (error) setError('');
              }}
              placeholder="例如：临时休市"
              className="settings-input h-10 w-full min-w-0 px-2.5 text-base sm:h-9 sm:text-xs"
            />
          </div>

          <div className="min-w-0">
            <label htmlFor={`${formId}-start`} className="mb-1 block text-[11px] text-[var(--text-muted)]">
              休市开始日期
            </label>
            <input
              id={`${formId}-start`}
              name="startDate"
              type="date"
              aria-label="休市开始日期"
              value={startDateDraft}
              disabled={saving || loading}
              onChange={e => {
                setStartDateDraft(e.target.value);
                if (error) setError('');
              }}
              className="settings-input h-10 w-full min-w-0 px-2.5 font-mono text-base sm:h-9 sm:text-xs"
            />
          </div>

          <div className="min-w-0">
            <label htmlFor={`${formId}-end`} className="mb-1 block text-[11px] text-[var(--text-muted)]">
              休市结束日期
            </label>
            <input
              id={`${formId}-end`}
              name="endDate"
              type="date"
              aria-label="休市结束日期"
              value={endDateDraft}
              disabled={saving || loading}
              onChange={e => {
                setEndDateDraft(e.target.value);
                if (error) setError('');
              }}
              className="settings-input h-10 w-full min-w-0 px-2.5 font-mono text-base sm:h-9 sm:text-xs"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <button
            type="submit"
            disabled={saving || loading}
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-bold text-white transition-all hover:bg-red-700 active:scale-[0.98] disabled:opacity-50 sm:h-9 sm:w-auto"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? '保存中…' : '添加休市区间'}</span>
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-red-500/20 bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      {statusMessage && (
        <p role="status" aria-live="polite" className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </p>
      )}
    </section>
  );
}
