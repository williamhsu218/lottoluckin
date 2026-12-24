import { useState } from 'react';
import { apiJson } from '../../shared/api-client';
import type { GenerationContext } from '../../shared/ticket';
import ProbabilityReceipt from '../workbench/components/ProbabilityReceipt';
export default function ArchivedReceipt({ recordId }: { recordId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ generation: GenerationContext | null } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true); setError('');
    try { setResult(await apiJson(`/api/history/${recordId}/generation`)); }
    catch (e) { setError(e instanceof Error ? e.message : '回执读取失败'); }
    finally { setBusy(false); }
  };
  return <div className="archived-receipt">
    <button className="toolbar-button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open && !result && !busy) void load(); }}>查看已归档回执</button>
    {open && <div aria-live="polite">
      {busy && <p>正在读取回执…</p>}
      {error && <p role="alert">{error}<button className="toolbar-button" onClick={load}>重试</button></p>}
      {!busy && result && <ProbabilityReceipt generation={result.generation || undefined} archived />}
    </div>}
  </div>;
}
