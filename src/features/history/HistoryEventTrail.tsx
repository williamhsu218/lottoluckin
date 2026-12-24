import { useEffect, useState } from 'react';
import { apiJson } from '../../shared/api-client';
const names: Record<string,string> = {created:'保存记录',purchased:'标记实购',unpurchased:'取消实购',metadata_changed:'修改购买信息或实得奖金',jsonb_migrated:'补全结构化数据',updated:'更新记录',deleted:'删除记录'};
export default function HistoryEventTrail({recordId}:{recordId:string}) {
  const [open,setOpen]=useState(false);
  const [events,setEvents]=useState<any[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const load=async(after?:string)=>{setBusy(true);try{const result=await apiJson(`/api/history/${recordId}/events${after?`?after=${after}`:''}`);setEvents(prev=>after?[...prev,...result.events]:result.events);setCursor(result.nextCursor);setError('');}catch(error){setError(error instanceof Error?error.message:'事件读取失败');}finally{setBusy(false);}};
  useEffect(()=>{if(open)void load();},[recordId,open]);
  return <div className="mt-4 border-t border-[var(--border-card)] pt-3 text-xs">
    <button className="toolbar-button" aria-expanded={open} onClick={()=>setOpen(!open)}>查看记录变更</button>
    {open && <div className="mt-3 space-y-2" aria-live="polite">
      {events.map(event=><p key={event.id}>{new Date(event.occurred_at).toLocaleString('zh-CN',{hour12:false})} · {names[event.kind] || '更新记录'}</p>)}
      {busy && <p>正在读取变更…</p>}{error && <p role="alert">{error}<button className="toolbar-button ml-2" onClick={()=>load()}>重试</button></p>}
      {!busy && !error && !events.length && <p>事件记录从 2.1.0 起启用，旧记录可能没有可追溯事件。</p>}
      {cursor && <button className="toolbar-button" disabled={busy} onClick={()=>load(cursor)}>加载更多变更</button>}
    </div>}
  </div>;
}
