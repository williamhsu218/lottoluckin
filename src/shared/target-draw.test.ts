import { describe, expect, it } from 'vitest';
import { nextScheduledDrawDate, resolveTargetDrawContext } from './target-draw';

describe('target draw resolution', () => {
  it('moves from a Wednesday issue to the next Saturday issue', () => {
    expect(resolveTargetDrawContext('26106', '2026-09-16')).toEqual({
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    });
  });

  it('resets the issue sequence when the next scheduled draw enters a new year', () => {
    expect(resolveTargetDrawContext('26153', '2026-12-30')).toMatchObject({
      targetDrawNum: '27001',
      targetDrawDate: '2027-01-02',
    });
  });

  it('rejects malformed dates and finds Monday after Saturday', () => {
    expect(nextScheduledDrawDate('2026-09-19')).toBe('2026-09-21');
    expect(resolveTargetDrawContext('bad', '2026-09-16')).toBeNull();
    expect(resolveTargetDrawContext('26106', 'bad')).toBeNull();
  });
});
