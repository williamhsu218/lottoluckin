import { createHash } from 'node:crypto';
import { HttpError, UUID_PATTERN } from './http-errors';

export const BACKUP_VERSION = '2.0';
export type BackupRecord = {
  id: string; user_id: string | null; front: string; back: string; excluded: string;
  purchased: boolean; created_at: string; source_system: string;
  draws: unknown[] | null; metadata: Record<string, unknown> | null;
};
export type BackupValidation = { records: BackupRecord[]; total: number; invalid: { row: number; reason: string }[] };
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const alias = (row: Record<string, unknown>, snake: string, camel: string) => {
  if (row[snake] !== undefined && row[camel] !== undefined && row[snake] !== row[camel]) throw new Error(`${snake} 与 ${camel} 不一致`);
  return row[snake] ?? row[camel];
};

export function validateHistoryBackup(payload: unknown): BackupValidation {
  if (!Array.isArray(payload) && (!object(payload) || (payload.version !== undefined && !['1.0', BACKUP_VERSION].includes(String(payload.version))))) {
    throw new HttpError(400, '不支持的备份版本');
  }
  const input = Array.isArray(payload) ? payload : (payload as Record<string, unknown>).records;
  if (!Array.isArray(input) || input.length === 0 || input.length > 100000) throw new HttpError(400, '备份需包含 1 至 100000 条记录');
  if (object(payload) && payload.count !== undefined && payload.count !== input.length) throw new HttpError(400, '备份记录数量与声明不一致');
  const records: BackupRecord[] = [], invalid: BackupValidation['invalid'] = [];
  const seen = new Set<string>();
  input.forEach((value, index) => {
    try {
      if (!object(value)) throw new Error('记录格式无效');
      if (typeof value.id !== 'string' || !UUID_PATTERN.test(value.id)) throw new Error('缺少有效的记录 ID');
      const id = value.id.toLowerCase();
      if (seen.has(id)) throw new Error('备份内包含重复 ID');
      seen.add(id);
      const userId = alias(value, 'user_id', 'userId') ?? null;
      const createdAt = alias(value, 'created_at', 'createdAt');
      const source = alias(value, 'source_system', 'sourceSystem') ?? 'backup_import';
      if (userId !== null && (typeof userId !== 'string' || !UUID_PATTERN.test(userId))) throw new Error('用户来源 ID 无效');
      if (typeof createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(createdAt) || !Number.isFinite(Date.parse(createdAt))) throw new Error('创建时间必须为带时区的有效日期');
      if (new Date(createdAt.slice(0, 10) + 'T00:00:00Z').toISOString().slice(0, 10) !== createdAt.slice(0, 10)) throw new Error('创建日期无效');
      if (typeof value.front !== 'string' || !value.front.trim()) throw new Error('缺少原始号码数据');
      if (value.back !== undefined && typeof value.back !== 'string') throw new Error('后区字段必须为文本');
      if (value.excluded !== undefined && typeof value.excluded !== 'string') throw new Error('原始元数据必须为文本');
      if (typeof value.purchased !== 'boolean') throw new Error('实购标记必须为布尔值');
      if (typeof source !== 'string' || !source || source.length > 100) throw new Error('来源字段无效');
      if (value.draws != null && !Array.isArray(value.draws)) throw new Error('结构化号码必须为数组或 null');
      if (value.metadata != null && !object(value.metadata)) throw new Error('结构化元数据必须为对象或 null');
      records.push({ id, user_id: typeof userId === 'string' ? userId.toLowerCase() : null,
        front: value.front, back: value.back as string ?? '[]', excluded: value.excluded as string ?? '{}', purchased: value.purchased,
        created_at: new Date(createdAt).toISOString(), source_system: source,
        draws: value.draws as unknown[] ?? null, metadata: value.metadata as Record<string, unknown> ?? null });
    } catch (error) { invalid.push({ row: index + 1, reason: error instanceof Error ? error.message : '记录格式无效' }); }
  });
  if (object(payload) && payload.digest !== undefined && invalid.length === 0 && payload.digest !== backupDigest(records)) throw new HttpError(400, '备份内容摘要不匹配，请使用完整的原始备份文件');
  return { records, total: input.length, invalid };
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
export function recordFingerprint(record: BackupRecord, includeSource = true) {
  const { source_system: source, ...rest } = record;
  return JSON.stringify(stable(includeSource ? { ...rest, source_system: source } : rest));
}
export function backupDigest(records: BackupRecord[]) {
  return createHash('sha256').update(records.slice().sort((a, b) => a.id.localeCompare(b.id)).map(r => recordFingerprint(r)).join('\n')).digest('hex');
}
export function classifyBackup(records: BackupRecord[], existing: BackupRecord[]) {
  const byId = new Map(existing.map(r => [r.id, r]));
  let duplicates = 0, conflicts = 0, added = 0;
  for (const record of records) {
    const current = byId.get(record.id);
    if (!current) added++;
    // v1 did not export source_system. Its absence must not create a conflict by itself.
    else if (recordFingerprint(record, record.source_system !== 'backup_import') === recordFingerprint(current, record.source_system !== 'backup_import')) duplicates++;
    else conflicts++;
  }
  return { added, duplicates, conflicts };
}
