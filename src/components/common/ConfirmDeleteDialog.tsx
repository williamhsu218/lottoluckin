import { useId, useState } from 'react';
import ModalDialog from './ModalDialog';
import type { HistoryRecord } from '../../features/history/hooks/useDrawHistory';
export default function ConfirmDeleteDialog({ record, onClose, onConfirm }: {
  record: HistoryRecord; onClose: () => void; onConfirm: () => Promise<boolean>;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  let name = '号码记录';
  try { name = JSON.parse(record.excluded).pkg || name; } catch { /* legacy metadata */ }
  return <ModalDialog labelId={`${id}-title`} descriptionId={`${id}-description`} busy={busy} onClose={onClose}>
    <div className="dialog-content">
      <h2 id={`${id}-title`}>删除这张票面？</h2>
      <p id={`${id}-description`}>{new Date(record.created_at).toLocaleString('zh-CN', { hour12: false })} · {name} · {record.purchased ? '已实购' : '未标记实购'}。删除后无法在账本恢复{record.purchased ? '，并将移出实购统计' : ''}。</p>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="toolbar-button" autoFocus disabled={busy} onClick={onClose}>保留记录</button>
        <button className="settings-danger" disabled={busy} onClick={async () => {
          setBusy(true); setError('');
          try { if (await onConfirm()) onClose(); else setError('删除未完成，记录仍保留。请检查连接后重试。'); }
          catch { setError('删除未完成，记录仍保留。请稍后重试。'); }
          finally { setBusy(false); }
        }}>{busy ? '删除中…' : '确认删除'}</button>
      </div>
    </div>
  </ModalDialog>;
}
