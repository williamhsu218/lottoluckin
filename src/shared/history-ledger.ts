import { checkHits, findPackageByStoredValue, getPackagePurchaseOptions, type LottoResult } from './lottery';

export interface LedgerHistoryRecord {
  id: string;
  front: string;
  back: string;
  excluded: string;
  purchased: boolean;
  created_at: string;
  user_id?: string;
}

export type LedgerStatus = 'won' | 'lost' | 'waiting' | 'unmatched';

export type LedgerEntry = {
  record: LedgerHistoryRecord;
  purchasedAt: string;
  packageName: string;
  cost: number;
  prize: number | null;
  estimatedPrize: number | null;
  actualPrize: number | null;
  prizeIsEstimated: boolean;
  net: number | null;
  status: LedgerStatus;
  match: ReturnType<typeof checkHits>;
};

export function readHistoryMetadata(record: Pick<LedgerHistoryRecord, 'excluded'>) {
  try {
    const parsed = JSON.parse(record.excluded || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getHistoryRecordCost(record: LedgerHistoryRecord) {
  const metadata = readHistoryMetadata(record);
  const storedPrice = Number(metadata.price);
  if (Number.isFinite(storedPrice) && storedPrice >= 0) return storedPrice;
  const pkg = findPackageByStoredValue(metadata.package_id, metadata.pkg);
  if (!pkg) return 0;
  const additional = metadata.additional === true || String(metadata.pkg || '').endsWith('追加');
  return getPackagePurchaseOptions(pkg).find(option => option.additional === additional)?.price ?? pkg.price;
}

export function buildHistoryLedger(history: LedgerHistoryRecord[], lotteryResults: LottoResult[]): LedgerEntry[] {
  const latestDrawTime = lotteryResults
    .map(result => new Date(result.lotteryDrawTime).getTime())
    .filter(Number.isFinite)
    .sort((left, right) => right - left)[0] ?? 0;

  return history
    .filter(record => record.purchased)
    .map((record): LedgerEntry => {
      const metadata = readHistoryMetadata(record);
      const purchasedAt = metadata.purchased_at || record.created_at;
      const cost = getHistoryRecordCost(record);
      const match = checkHits(record, lotteryResults);
      const actualPrizeValue = Number(metadata.actual_prize);
      const actualPrize = metadata.actual_prize != null && metadata.actual_prize !== '' && Number.isFinite(actualPrizeValue) && actualPrizeValue >= 0
        ? actualPrizeValue
        : null;

      if (!match || match.isWaiting) {
        const purchaseTime = new Date(purchasedAt).getTime();
        const status: LedgerStatus = latestDrawTime > 0 && purchaseTime <= latestDrawTime
          ? 'unmatched'
          : 'waiting';
        return {
          record,
          purchasedAt,
          packageName: metadata.pkg || '未命名套票',
          cost,
          prize: actualPrize,
          estimatedPrize: null,
          actualPrize,
          prizeIsEstimated: false,
          net: actualPrize == null ? null : actualPrize - cost,
          status,
          match,
        };
      }

      const winningLines = match.winningLines ?? [];
      const estimatedPrize = winningLines.some(line => line.totalPrizeNum == null) ? null : winningLines.reduce(
        (sum: number, line: { totalPrizeNum?: number | null }) => sum + (Number(line.totalPrizeNum) || 0),
        0,
      );
      const won = winningLines.length > 0;
      const prize = actualPrize ?? estimatedPrize;

      return {
        record,
        purchasedAt,
        packageName: metadata.pkg || '未命名套票',
        cost,
        prize,
        estimatedPrize,
        actualPrize,
        prizeIsEstimated: actualPrize == null && winningLines.some((line: { hasFloating?: boolean }) => Boolean(line.hasFloating)),
        net: prize == null ? null : prize - cost,
        status: won ? 'won' : 'lost',
        match,
      };
    })
    .sort((left, right) => new Date(right.purchasedAt).getTime() - new Date(left.purchasedAt).getTime());
}

export function summarizeHistoryLedger(entries: LedgerEntry[]) {
  const settled = entries.filter(entry => entry.status === 'won' || entry.status === 'lost');
  const totalCost = entries.reduce((sum, entry) => sum + entry.cost, 0);
  const totalPrize = entries.reduce((sum, entry) => sum + (entry.prize ?? 0), 0);
  return {
    purchaseCount: entries.length,
    winningCount: entries.filter(entry => entry.status === 'won').length,
    waitingCount: entries.filter(entry => entry.status === 'waiting').length,
    unmatchedCount: entries.filter(entry => entry.status === 'unmatched').length,
    totalCost,
    unknownPrizeCount: entries.filter(entry => entry.status === 'won' && entry.prize == null).length,
    totalPrize,
    net: totalPrize - totalCost,
    winRate: settled.length === 0 ? 0 : entries.filter(entry => entry.status === 'won').length / settled.length,
    hasEstimatedPrize: entries.some(entry => entry.prizeIsEstimated),
  };
}

export function groupHistoryLedgerByMonth(entries: LedgerEntry[]) {
  const groups = new Map<string, { month: string; cost: number; prize: number }>();
  entries.forEach(entry => {
    const date = new Date(entry.purchasedAt);
    if (Number.isNaN(date.getTime())) return;
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const group = groups.get(month) || { month, cost: 0, prize: 0 };
    group.cost += entry.cost;
    group.prize += entry.prize ?? 0;
    groups.set(month, group);
  });
  return [...groups.values()]
    .sort((left, right) => left.month.localeCompare(right.month))
    .slice(-6);
}
