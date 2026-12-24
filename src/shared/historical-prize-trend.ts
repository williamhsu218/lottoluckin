import { getPrizeLevel, parseHistoryRecord, type DrawSet, type LottoResult } from './lottery';

export type HistoricalPrizeTrendRecord = {
  id?: string;
  front: string;
  excluded?: string;
  created_at: string;
};

export type HistoricalPrizeNumberFrequency = {
  number: number;
  hitCount: number;
  periodCount: number;
  prizeLevelCounts: Record<number, number>;
};

export type HistoricalPrizeTrendSummary = {
  generatedRecordCount: number;
  testedDrawCount: number;
  winningRecordCount: number;
  winningPeriodCount: number;
  winningGroupCount: number;
  front: HistoricalPrizeNumberFrequency[];
  back: HistoricalPrizeNumberFrequency[];
};

const TOP_PRIZE_MAX_LEVEL = 4;

function toCalendarDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseOfficialResult(result: LottoResult) {
  const numbers = String(result?.lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
  if (numbers.length !== 7) return null;
  const front = numbers.slice(0, 5);
  const back = numbers.slice(5, 7);
  if (new Set(front).size !== 5 || new Set(back).size !== 2) return null;
  if (front.some(number => number < 1 || number > 35) || back.some(number => number < 1 || number > 12)) return null;
  return { front, back };
}

function isGeneratedRecord(record: HistoricalPrizeTrendRecord) {
  if (!record.excluded) return true;
  try {
    const metadata = JSON.parse(record.excluded) as { mode?: unknown; source?: unknown };
    return metadata.mode !== 'manual' && metadata.source !== 'manual_entry';
  } catch {
    return true;
  }
}

function incrementNumber(
  numbers: Map<number, { hitCount: number; periodKeys: Set<string>; prizeLevelCounts: Record<number, number> }>,
  number: number,
  periodKey: string,
  prizeLevel: number,
) {
  const current = numbers.get(number) || { hitCount: 0, periodKeys: new Set<string>(), prizeLevelCounts: {} };
  current.hitCount += 1;
  current.periodKeys.add(periodKey);
  current.prizeLevelCounts[prizeLevel] = (current.prizeLevelCounts[prizeLevel] || 0) + 1;
  numbers.set(number, current);
}

function sortFrequency(numbers: Map<number, { hitCount: number; periodKeys: Set<string>; prizeLevelCounts: Record<number, number> }>) {
  return [...numbers.entries()]
    .map(([number, value]) => ({
      number,
      hitCount: value.hitCount,
      periodCount: value.periodKeys.size,
      prizeLevelCounts: value.prizeLevelCounts,
    }))
    .sort((left, right) =>
      right.hitCount - left.hitCount
      || right.periodCount - left.periodCount
      || left.number - right.number,
    );
}

export function buildHistoricalPrizeTrendSummary(
  records: HistoricalPrizeTrendRecord[],
  results: LottoResult[],
): HistoricalPrizeTrendSummary {
  const frontNumbers = new Map<number, { hitCount: number; periodKeys: Set<string>; prizeLevelCounts: Record<number, number> }>();
  const backNumbers = new Map<number, { hitCount: number; periodKeys: Set<string>; prizeLevelCounts: Record<number, number> }>();
  const winningRecordIds = new Set<string>();
  const winningPeriodKeys = new Set<string>();
  let generatedRecordCount = 0;
  let testedDrawCount = 0;
  let winningGroupCount = 0;

  const parsedResults = results.map(result => ({result,drawDate:toCalendarDate(result.lotteryDrawTime),parsed:parseOfficialResult(result)}))
    .filter(item => item.parsed).sort((a,b)=>a.drawDate.localeCompare(b.drawDate));
  records.forEach((record, recordIndex) => {
    if (!isGeneratedRecord(record)) return;
    const generatedDate = toCalendarDate(record.created_at);
    const draws = parseHistoryRecord(record);
    if (!generatedDate || draws.length === 0) return;
    generatedRecordCount += 1;

    const laterDraws = parsedResults.filter(item => item.drawDate > generatedDate);
    testedDrawCount += laterDraws.length;

    laterDraws.forEach(({ result, parsed }) => {
      if (!parsed) return;
      const periodKey = `${record.id || recordIndex}:${result.lotteryDrawNum}`;
      let periodHasWinningGroup = false;

      draws.forEach((draw: DrawSet) => {
        const frontHits = draw.front.filter(number => parsed.front.includes(number));
        const backHits = draw.back.filter(number => parsed.back.includes(number));
        const prizeLevel = getPrizeLevel(Math.min(5, frontHits.length), Math.min(2, backHits.length), result.lotteryDrawNum);
        if (prizeLevel < 1 || prizeLevel > TOP_PRIZE_MAX_LEVEL) return;

        periodHasWinningGroup = true;
        winningGroupCount += 1;
        frontHits.forEach(number => incrementNumber(frontNumbers, number, periodKey, prizeLevel));
        backHits.forEach(number => incrementNumber(backNumbers, number, periodKey, prizeLevel));
      });

      if (periodHasWinningGroup) {
        winningRecordIds.add(record.id || String(recordIndex));
        winningPeriodKeys.add(periodKey);
      }
    });
  });

  return {
    generatedRecordCount,
    testedDrawCount,
    winningRecordCount: winningRecordIds.size,
    winningPeriodCount: winningPeriodKeys.size,
    winningGroupCount,
    front: sortFrequency(frontNumbers),
    back: sortFrequency(backNumbers),
  };
}
