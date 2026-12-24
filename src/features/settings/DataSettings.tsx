import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, Upload, RefreshCw, Save } from 'lucide-react';
import { apiFetch } from '../../shared/api-client';
import OfficialSyncPanel from './OfficialSyncPanel';
import HolidayClosuresPanel from './HolidayClosuresPanel';

export default function DataSettings({historyApiUrl,onSaveHistoryApi}:{historyApiUrl:string;onSaveHistoryApi:(url:string)=>void}) {
  // 数据源与同步状态
  const [historyUrlDraft, setHistoryUrlDraft] = useState(historyApiUrl);
  const [dataStats, setDataStats] = useState<any>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [importPreview, setImportPreview] = useState<{ payload: unknown; added: number; duplicates: number; conflicts: number; invalid: { row: number; reason: string }[] } | null>(null);
  const [statsRefreshKey, setStatsRefreshKey] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasLoadedStatsRef = useRef(false);

  // 加载数据库状态
  const loadDatabaseStats = async () => {
    try {
      const res = await apiFetch('/api/data/stats');
      if (res.ok) {
        setDataStats(await res.json());
        if (hasLoadedStatsRef.current) {
          setStatsRefreshKey(n => n + 1);
        }
        hasLoadedStatsRef.current = true;
      }
    } catch { setImportMessage('数据库状态读取失败，请重试'); }
  };

  useEffect(() => {
    loadDatabaseStats();
  }, []);

  const handleSyncAllLottery = async () => {
    setSyncingAll(true);
    setSyncMessage('');
    try {
      const res = await apiFetch('/api/lottery/sync-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '同步失败');
      setSyncMessage(`已同步近 ${data.fetched} 期开奖（本地最新第 ${data.stats?.latest_draw_num || '—'} 期）；未执行历史缺期校验。`);
      loadDatabaseStats();
    } catch (err: any) {
      setSyncMessage('同步失败: ' + err.message);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleExportData = async () => {
    try {
      const res = await apiFetch('/api/data/export');
      if (!res.ok) throw new Error('导出失败');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lottoluck_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      setImportMessage('导出备份失败: ' + err.message);
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportMessage('');
    setImportPreview(null);
    try {
      if (file.size > 32 * 1024 * 1024) throw new Error('备份文件超过 32 MB 上限');
      const text = await file.text();
      const parsed = JSON.parse(text);

      const res = await apiFetch('/api/data/import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '导入失败');
      setImportPreview({ payload: parsed, ...data });
      setImportMessage(data.valid ? '校验完成，请核对后导入新增记录。已有记录将全部保留。' : '校验未通过，未导入任何记录。请修正备份后重试。');
    } catch (err: any) {
      setImportMessage('导入失败: ' + err.message);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const confirmImport = async () => {
    if (!importPreview || importPreview.invalid.length || importing) return;
    setImporting(true);
    try {
      const response = await apiFetch('/api/data/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(importPreview.payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '导入失败');
      setImportMessage(`已新增 ${result.inserted} 条；重复 ${result.duplicates} 条、冲突 ${result.conflicts} 条均保留原记录。`);
      setImportPreview(null);
      await loadDatabaseStats();
    } catch (error) { setImportMessage(error instanceof Error ? error.message : '导入失败'); }
    finally { setImporting(false); }
  };

  const saveHistorySource = () => {
    if (historyUrlDraft.trim()) { try { const url = new URL(historyUrlDraft.trim()); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error(); } catch { setImportMessage('请输入不含账号密码的 HTTP 或 HTTPS 地址'); return; } }
    onSaveHistoryApi(historyUrlDraft.trim());
    setImportMessage('备用数据源接口已保存');
  };

  return (
              <div className=" space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-[var(--text-main)]">官方开奖数据与备份管理</h2>
                  <p className="mt-1 text-xs text-[var(--text-muted)] leading-relaxed">
                    管理已收录的历史开奖数据，并支持本地号码记录导出与恢复。
                  </p>
                </div>

                {/* 官方开奖库状态与同步 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-main)]">官方大乐透开奖数据库</h3>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        {dataStats ? (
                          <>已收录 <strong className="font-mono font-bold text-red-700 dark:text-red-400">{dataStats.official_count ?? '—'}</strong> 期历史开奖数据 (最早第 {dataStats.oldest_draw_num || '—'} 期 · 最新第 {dataStats.latest_draw_num || '—'} 期)</>
                        ) : (
                          '正在读取开奖数据库状态...'
                        )}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleSyncAllLottery}
                      disabled={syncingAll}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--text-main)] transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] active:scale-[0.98] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 text-[var(--text-muted)] ${syncingAll ? 'animate-spin' : ''}`} />
                      <span>{syncingAll ? '正在同步近期开奖…' : '同步近期开奖'}</span>
                    </button>
                  </div>

                  {syncMessage && (
                    <div className="mt-3 rounded-xl border border-sky-500/20 bg-sky-500/10 p-2.5 text-xs text-sky-700 dark:text-sky-300">
                      {syncMessage}
                    </div>
                  )}
                </section>

                <OfficialSyncPanel onCompleted={loadDatabaseStats} />

                <HolidayClosuresPanel refreshKey={statsRefreshKey} />

                {/* 备份与恢复 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <h3 className="text-sm font-bold text-[var(--text-main)]">本地推演记录与已购账本备份</h3>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    已累计推演 <strong className="font-mono font-bold text-[var(--text-main)]">{dataStats?.history_count ?? '—'}</strong> 条记录，其中标记实购 <strong className="font-mono font-bold text-emerald-700">{dataStats?.purchased_count ?? '—'}</strong> 笔
                  </p>

                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={handleExportData}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--text-main)] transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] active:scale-[0.98]"
                    >
                      <Download className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <span>导出 JSON 备份文件</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={importing}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--text-main)] transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] active:scale-[0.98] disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <span>{importing ? '正在导入中...' : '从 JSON 文件导入恢复'}</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json"
                      onChange={handleImportFile}
                      className="hidden"
                    />
                  </div>

                  {importPreview && <div className="mt-3 rounded-xl border border-[var(--border-card)] p-3 text-xs" aria-label="备份导入预览">
                    <p>新增 {importPreview.added} 条 · 重复 {importPreview.duplicates} 条 · 冲突 {importPreview.conflicts} 条 · 无效 {importPreview.invalid.length} 条</p>
                    <p className="mt-2 text-[var(--text-muted)]">只导入新增记录；重复和冲突保留本地原记录。有无效记录时整批停止。</p>
                    {importPreview.invalid.slice(0, 5).map(item => <p key={item.row} className="mt-1 text-red-700">第 {item.row} 条：{item.reason}</p>)}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button className="toolbar-button" disabled={importing || importPreview.invalid.length > 0 || importPreview.added === 0} onClick={confirmImport}>导入新增记录</button>
                      <button className="toolbar-button" disabled={importing} onClick={() => setImportPreview(null)}>取消</button>
                    </div>
                  </div>}
                  {importMessage && (
                    <div className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                      {importMessage}
                    </div>
                  )}
                </section>

                {/* 备用接口配置 */}
                <section className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                  <h3 className="text-sm font-bold text-[var(--text-main)]">备用官方开奖抓取接口</h3>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">若默认体彩官网网络受限，可在此配置备用代理 API</p>
                  <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <input
                      type="url"
                      value={historyUrlDraft}
                      onChange={e => setHistoryUrlDraft(e.target.value)}
                      placeholder="https://..."
                      className="settings-input h-9 flex-1"
                    />
                    <button
                      type="button"
                      onClick={saveHistorySource}
                      className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-bold text-white  transition-all hover:bg-red-700 active:scale-[0.98]"
                    >
                      <Save className="h-3.5 w-3.5" /> 保存接口
                    </button>
                  </div>
                </section>
              </div>

  );
}
