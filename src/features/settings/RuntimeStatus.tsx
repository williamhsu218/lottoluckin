import { useEffect, useState } from 'react';
import { apiJson } from '../../shared/api-client';
export default function RuntimeStatus() {
  const [status,setStatus]=useState<any>(null);
  const [error,setError]=useState('');
  const load=async()=>{try{setStatus(await apiJson('/api/data/runtime'));setError('');}catch(error){setError(error instanceof Error?error.message:'状态读取失败');}};
  useEffect(()=>{void load();},[]);
  return <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-bold">系统运行状态</h3><button className="toolbar-button" onClick={load}>刷新状态</button></div>
    {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
    {!status && !error && <p role="status">正在读取…</p>}
    {status && <><dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
      {[
        ['版本',status.release.version],['数据库',status.database.ready?'就绪':'不可用'],['开奖记录',status.database.official_count ?? '—'],['历史记录',status.database.history_count ?? '—'],
        ['运行时间',`${Math.floor(status.metrics.uptimeSeconds/60)} 分钟`],['内存',`${Math.round(status.metrics.rssBytes/1024/1024)} MB`],['接口平均耗时',`${status.metrics.meanLatencyMs} ms`],['接口错误',status.metrics.apiErrors],
      ].map(([name,value])=><div key={name}><dt className="text-[var(--text-muted)]">{name}</dt><dd className="mt-1 font-bold">{value}</dd></div>)}
    </dl><details className="mt-4 text-xs"><summary className="cursor-pointer">版本与数据诊断</summary><div className="mt-3 space-y-2 break-all text-[var(--text-muted)]">
      <p>源码摘要：{status.release.sourceDigest || '开发环境未构建'}</p><p>规则版本：{status.release.ruleVersion || '—'}</p><p>策略：{status.release.strategyVersions?.join('、') || '—'}</p><p>Schema：{status.schema?.join('、') || '—'}</p><p>历史批次未关联：{status.generation?.legacy_unresolved ?? '—'}（缺少精确标识，保留原记录）</p>
    </div></details></>}
  </section>;
}
