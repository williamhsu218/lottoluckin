import { useEffect, useState } from 'react';
import { apiJson } from '../../shared/api-client';

type Job = { status: string; progress: { pagesDone?: number; totalPages?: number; fetched?: number; total?: number; missing?: string[]; conflicts?: number; error?: string }; finished_at?: string };
export default function OfficialSyncPanel({ onCompleted }: { onCompleted: () => void }) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [pollRevision, setPollRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await apiJson<{job:Job|null}>('/api/lottery/sync/status', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJob(result.job); setError('');
        if (result.job?.status === 'running') timer = setTimeout(poll, 1500);
        else if (result.job?.status === 'completed') onCompleted();
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : '同步状态读取失败'); }
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [pollRevision]);
  const start = async () => {
    setStarting(true); setError('');
    try { const result = await apiJson('/api/lottery/sync/full', {method:'POST'}); setJob(result.job); setPollRevision(n=>n+1); }
    catch (error) { setError(error instanceof Error ? error.message : '启动同步失败'); }
    finally { setStarting(false); }
  };
  const running = starting || job?.status === 'running';
  return <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
    <h3 className="text-sm font-bold">完整历史与缺期校验</h3>
    <p className="my-2 text-xs leading-5 text-[var(--text-muted)]">逐页获取体彩官方目录，校验期号和数量。同步中断可重新执行，已有记录与实得奖金会保留。</p>
    <button className="toolbar-button" disabled={running && !error} onClick={error && running ? () => setPollRevision(n=>n+1) : start}>{error && running ? '重新读取同步状态' : running ? '正在同步完整历史…' : '补全并校验完整历史'}</button>
    {job && <div role="status" aria-live="polite" className="mt-3 space-y-2 text-xs">
      <p>{({running:'同步中',completed:'完整校验通过',partial:'部分完成，待重试',failed:'同步未完成'} as Record<string,string>)[job.status] || job.status} · {job.progress.pagesDone || 0}/{job.progress.totalPages || '—'} 页 · 已获取 {job.progress.fetched || 0}/{job.progress.total || '—'} 期</p>
      {job.status==='running' && <progress className="w-full" value={job.progress.pagesDone || 0} max={job.progress.totalPages || 1} aria-label="完整历史同步进度" />}
      {!!job.progress.conflicts && <p>本地冲突 {job.progress.conflicts} 期，未覆盖已有号码。</p>}
      {!!job.progress.missing?.length && <p>缺期：{job.progress.missing.slice(0,20).join('、')}</p>}
      {job.progress.error && <p>{job.progress.error}</p>}
    </div>}
    {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
  </section>;
}
