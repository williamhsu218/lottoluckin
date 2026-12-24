import { describe, expect, it } from 'vitest';
import { backupDigest, validateHistoryBackup } from './history-backup';
const record = { id: '00000000-0000-0000-0000-000000000001', front: 'legacy', purchased: false, created_at: '2025-01-01T00:00:00Z' };
describe('history backup preflight', () => {
  it('rejects missing dates, duplicate IDs and inconsistent aliases before writing', () => {
    const result = validateHistoryBackup({ records: [record, record, { ...record, id: 'bad' }] });
    expect(result.invalid).toHaveLength(2);
    expect(validateHistoryBackup({ records: [{ ...record, createdAt: '2026-01-01T00:00:00Z' }] }).invalid).toHaveLength(1);
    expect(validateHistoryBackup({ records: [{ ...record, created_at: undefined }] }).invalid).toHaveLength(1);
  });
  it('rejects unsupported versions and mismatched record counts', () => {
    expect(() => validateHistoryBackup({ version: '99.0', records: [record] })).toThrow('不支持');
    expect(() => validateHistoryBackup({ count: 2, records: [record] })).toThrow('数量');
  });
  it('canonicalizes metadata keys, record order and timezone in digests', () => {
    const a = validateHistoryBackup({ records: [{ ...record, metadata: { b: 1, a: 2 } }] }).records;
    const b = validateHistoryBackup({ records: [{ ...record, created_at: '2025-01-01T08:00:00+08:00', metadata: { a: 2, b: 1 } }] }).records;
    expect(backupDigest(a)).toBe(backupDigest(b));
  });
});
