import ModalDialog from './ModalDialog';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, TicketPlus, X } from 'lucide-react';
import {
  CUSTOM_PURCHASE_OPTIONS,
  parseCustomPurchase,
  type CustomPurchaseType,
  type ParsedCustomPurchase,
} from '../../shared/custom-purchase';
import { PACKAGES, formatNumber } from '../../shared/lottery';

type CustomPurchaseDialogProps = {
  onClose: () => void;
  onSave: (purchase: ParsedCustomPurchase) => Promise<void>;
};

function createExample(ticketType: CustomPurchaseType) {
  if (ticketType === 'compound') return '01 05 09 13 22 31 + 03 08 11';
  const pkg = PACKAGES.find(item => item.id === ticketType);
  if (!pkg) return '';
  let groupIndex = 0;
  return pkg.configs.flatMap(config => Array.from({ length: config.count }, () => {
    const front = Array.from({ length: config.f }, (_, index) => ((groupIndex * 5 + index) % 35) + 1).sort((a, b) => a - b);
    const back = Array.from({ length: config.b }, (_, index) => ((groupIndex * 2 + index) % 12) + 1).sort((a, b) => a - b);
    groupIndex += 1;
    return `${front.map(formatNumber).join(' ')} + ${back.map(formatNumber).join(' ')}`;
  })).join('\n');
}

export default function CustomPurchaseDialog({ onClose, onSave }: CustomPurchaseDialogProps) {
  const [ticketType, setTicketType] = useState<CustomPurchaseType>('p_1');
  const [additional, setAdditional] = useState(false);
  const [value, setValue] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const selectedOption = CUSTOM_PURCHASE_OPTIONS.find(option => option.id === ticketType) || CUSTOM_PURCHASE_OPTIONS[0];

  useEffect(() => {
    if (!selectedOption.supportsAdditional) setAdditional(false);
    setAttempted(false);
    setSaveError(null);
  }, [selectedOption.supportsAdditional, ticketType]);

  const validation = useMemo(() => {
    if (!value.trim()) return { purchase: null, error: null };
    try {
      return { purchase: parseCustomPurchase({ ticketType, value, additional }), error: null };
    } catch (error) {
      return { purchase: null, error: error instanceof Error ? error.message : '号码格式无法识别' };
    }
  }, [additional, ticketType, value]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    setSaveError(null);
    if (!validation.purchase) return;
    setSaving(true);
    try {
      await onSave(validation.purchase);
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : '自选号码保存失败');
    } finally {
      setSaving(false);
    }
  };

  const visibleError = saveError || (attempted ? validation.error || (!value.trim() ? '请先输入票面号码' : null) : validation.error);

  return (
    <ModalDialog labelId="custom-purchase-title" onClose={onClose} busy={saving} wide>
      <form
        className="flex max-h-[92dvh] w-full max-w-[760px] flex-col overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-card)] "
        onSubmit={submit}
      >
        <header className="flex items-start justify-between gap-4 border-b border-[var(--border-card)] px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-700">
              <TicketPlus className="h-5 w-5" />
            </span>
            <div>
              <h2 id="custom-purchase-title" className="text-xl font-black tracking-tight text-[var(--text-main)]">录入自选实购号码</h2>
              <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">选择票型并按票面逐组输入；保存后直接进入实购账本和历史回测。</p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="rounded-full p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)] disabled:opacity-50" aria-label="关闭自选号码录入">
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="custom-scrollbar flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]">
            <label className="grid gap-1.5 text-xs font-bold text-[var(--text-main)]">
              票型
              <select
                value={ticketType}
                onChange={event => setTicketType(event.target.value as CustomPurchaseType)}
                className="h-10 rounded-xl border border-[var(--border-card)] bg-[var(--surface-soft)] px-3 text-xs font-bold text-[var(--text-main)] outline-none transition-colors focus:border-emerald-500/50"
              >
                {CUSTOM_PURCHASE_OPTIONS.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
              </select>
            </label>

            <fieldset className="grid gap-1.5">
              <legend className="text-xs font-bold text-[var(--text-main)]">投注方式</legend>
              <div className="grid h-10 grid-cols-2 rounded-xl border border-[var(--border-card)] bg-[var(--surface-soft)] p-1">
                {[false, true].map(isAdditional => (
                  <button
                    key={String(isAdditional)}
                    type="button"
                    disabled={isAdditional && !selectedOption.supportsAdditional}
                    onClick={() => setAdditional(isAdditional)}
                    className={`rounded-lg text-xs font-bold transition-all ${additional === isAdditional ? 'bg-[var(--surface-raised)] text-emerald-700  dark:text-emerald-300' : 'text-[var(--text-muted)] hover:text-[var(--text-main)] disabled:cursor-not-allowed disabled:opacity-35'}`}
                  >
                    {isAdditional ? '追加' : '普通'}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>

          <div className="mt-3.5 rounded-xl border border-sky-500/20 bg-sky-500/8 px-3.5 py-2.5 text-xs text-sky-800 dark:text-sky-200">
            <strong className="font-bold">{selectedOption.description}</strong>
            <span className="mt-0.5 block text-xs opacity-80">格式：每组占一行，前后区用“+”分隔。示例：{selectedOption.example}</span>
          </div>

          <label className="mt-3.5 grid gap-1.5 text-xs font-bold text-[var(--text-main)]">
            票面号码
            <textarea
              ref={inputRef} autoFocus
              value={value}
              onChange={event => {
                setValue(event.target.value);
                setAttempted(false);
                setSaveError(null);
              }}
              rows={6}
              spellCheck={false}
              placeholder={createExample(ticketType)}
              className="custom-scrollbar min-h-[150px] resize-y rounded-xl border border-[var(--border-card)] bg-[var(--surface-soft)] p-3.5 font-mono text-xs leading-6 text-[var(--text-main)] outline-none transition-colors placeholder:text-[var(--text-disabled)] focus:border-emerald-500/50"
              aria-describedby="custom-purchase-help"
            />
          </label>

          <div id="custom-purchase-help" className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-disabled)]">
            <span>支持空格、逗号分隔号码，也可带“第 1 注”行号。</span>
            <button type="button" onClick={() => setValue(createExample(ticketType))} className="font-bold text-red-700 hover:text-red-700 dark:text-red-400">填入格式示例</button>
          </div>

          {visibleError ? (
            <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{visibleError}</span>
            </div>
          ) : validation.purchase ? (
            <div className="mt-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3.5">
              <div className="flex items-center justify-between gap-2 border-b border-emerald-500/20 pb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>已识别 {validation.purchase.draws.length} 组票面（折算 {validation.purchase.standardLines} 注 · {validation.purchase.packageName}）</span>
                </div>
                <strong className="shrink-0 whitespace-nowrap font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">¥ {validation.purchase.price}</strong>
              </div>
              <div className="mt-2.5 max-h-[160px] space-y-2 overflow-y-auto custom-scrollbar pr-1">
                {validation.purchase.draws.map((draw, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs">
                    <span className="w-6 shrink-0 font-mono text-xs text-[var(--text-disabled)]">#{formatNumber(idx + 1)}</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {draw.front.map(n => (
                        <span key={`f-${idx}-${n}`} className="ball-front flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ">
                          {formatNumber(n)}
                        </span>
                      ))}
                      <span className="px-0.5 text-xs font-bold text-[var(--text-disabled)]">+</span>
                      {draw.back.map(n => (
                        <span key={`b-${idx}-${n}`} className="ball-back flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ">
                          {formatNumber(n)}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <p className="mt-3 text-xs text-[var(--text-disabled)]">这里只保存本应用内的实购记录，不代表已经在官方渠道出票；购买时间按保存时刻记录。</p>
        </div>

        <footer className="flex items-center justify-end gap-2.5 border-t border-[var(--border-card)] bg-[var(--surface-soft)] px-5 py-3.5 sm:px-6">
          <button type="button" onClick={onClose} disabled={saving} className="inline-flex h-9 items-center rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] px-4 text-xs font-medium text-[var(--text-muted)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--text-main)] disabled:opacity-50">取消</button>
          <button type="submit" disabled={saving || !validation.purchase} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white  transition-all hover:bg-emerald-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {saving ? '正在保存...' : validation.purchase ? `存为已购 · ¥${validation.purchase.price}` : '存为已购'}
          </button>
        </footer>
      </form>
    </ModalDialog>
  );
}
