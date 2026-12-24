import type { LottoResult } from './lottery';

export const PRIZE_RULE_VERSION = 'dlt-rules-2026.1';
export type PrizeMode = 'historical' | 'current_simulation';
export type PrizeSource = 'announcement' | 'rule' | 'derived' | 'unknown' | 'simulation';
export type PrizeQuote = { amount: number | null; source: PrizeSource; ruleId: string; reason?: string };
export type PrizeRule = {
  id: string; start: string; end?: string; levels: number;
  fixed: Record<number, number>; additional: Record<number, number>; sources: string[];
};
const oldSources = ['https://zhs.mof.gov.cn/zhengcefabu/201312/t20131219_1026921.htm'];
export const PRIZE_RULES: PrizeRule[] = [
  { id: 'dlt-2007', start: '07001', end: '09120', levels: 8, fixed: { 4: 3000, 5: 500, 6: 200, 7: 10, 8: 5 }, additional: { 1: .6, 2: .6, 3: .6 }, sources: [...oldSources, 'https://www.js-lottery.com/cms/post-2574.html', 'https://www.js-lottery.com/xwzx/zdgz/cms/post-23886.html'] },
  { id: 'dlt-2009', start: '09121', end: '14051', levels: 8, fixed: { 4: 3000, 5: 600, 6: 100, 7: 10, 8: 5 }, additional: { 1: .6, 2: .6, 3: .6, 4: .5, 5: .5, 6: .5, 7: .5 }, sources: [...oldSources, 'https://www.js-lottery.com/xwzx/zdgz/cms/post-23886.html'] },
  { id: 'dlt-2014', start: '14052', end: '19018', levels: 6, fixed: { 4: 200, 5: 10, 6: 5 }, additional: { 1: .6, 2: .6, 3: .6, 4: .5, 5: .5 }, sources: ['https://m.mof.gov.cn/tzgg/201404/t20140421_1069584.htm', 'https://www.zjlottery.com/NewReport/201404/31248.html'] },
  { id: 'dlt-2019', start: '19019', end: '26013', levels: 9, fixed: { 3: 10000, 4: 3000, 5: 300, 6: 200, 7: 100, 8: 15, 9: 5 }, additional: { 1: .8, 2: .8 }, sources: ['https://www.zjlottery.com/Lotto/SuperLotto/201902/63845.html'] },
  { id: 'dlt-2026', start: '26014', levels: 7, fixed: {}, additional: { 1: .8, 2: .8 }, sources: ['https://m.lottery.gov.cn/ksjz/m/yxgz_dlt/', 'https://m.lottery.gov.cn/mltsz/jsq/index.html'] },
];
/** 现行规则（dlt-2026）三至七等奖单注奖金，按开奖前奖池是否达到 8 亿元分档。 */
export const DLT_2026_POOL_THRESHOLD = 800_000_000;
export function dlt2026TierAmounts(pool: number): number[] {
  return pool >= DLT_2026_POOL_THRESHOLD ? [6666, 380, 200, 18, 7] : [5000, 300, 150, 15, 5];
}
export function normalizeDrawNum(value: unknown): string | null {
  const raw = String(value ?? '');
  const normalized = /^20\d{5}$/.test(raw) ? raw.slice(2) : raw;
  return /^\d{5}$/.test(normalized) && +normalized.slice(2) > 0 && +normalized.slice(2) <= 200 && normalized >= '07001' ? normalized : null;
}
export function ruleForDraw(drawNum: string, mode: PrizeMode = 'historical'): PrizeRule | null {
  if (mode === 'current_simulation') return PRIZE_RULES[4];
  const number = normalizeDrawNum(drawNum);
  return number ? PRIZE_RULES.find(rule => number >= rule.start && (!rule.end || number <= rule.end)) || null : null;
}
export function prizeLevelForRule(f: number, b: number, rule: PrizeRule | null): number {
  if (!rule || !Number.isInteger(f) || !Number.isInteger(b) || f < 0 || f > 5 || b < 0 || b > 2) return 0;
  if (f === 5 && b === 2) return 1;
  if (f === 5 && b === 1) return 2;
  const key = `${f}+${b}`;
  const low = ['3+0', '2+1', '1+2', '0+2'];
  if (rule.levels === 8) {
    if (key === '5+0') return 3;
    if (key === '4+2') return 4;
    if (key === '4+1') return 5;
    if (key === '4+0' || key === '3+2') return 6;
    if (key === '3+1' || key === '2+2') return 7;
    return low.includes(key) ? 8 : 0;
  }
  if (rule.levels === 6) {
    if (key === '5+0' || key === '4+2') return 3;
    if (key === '4+1' || key === '3+2') return 4;
    if (['4+0', '3+1', '2+2'].includes(key)) return 5;
    return low.includes(key) ? 6 : 0;
  }
  if (rule.levels === 9) {
    const upper = ['5+0', '4+2', '4+1', '3+2', '4+0'];
    if (upper.includes(key)) return upper.indexOf(key) + 3;
    if (key === '3+1' || key === '2+2') return 8;
    return low.includes(key) ? 9 : 0;
  }
  if (key === '5+0' || key === '4+2') return 3;
  if (key === '4+1') return 4;
  if (key === '3+2' || key === '4+0') return 5;
  if (key === '3+1' || key === '2+2') return 6;
  return low.includes(key) ? 7 : 0;
}
export function parseAmount(value: unknown): number | null {
  if (value == null || String(value).trim() === '') return null;
  const text = String(value).replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(Math.round(number * 100)) ? number : null;
}
// Historical API rows can have wrong additional rows and omit lower levels. Gate by the applicable rule.
export function quotePrize(level: number, draw: LottoResult, options: { additional?: boolean; previousPool?: string; mode?: PrizeMode } = {}): PrizeQuote {
  const mode = options.mode || 'historical';
  const rule = ruleForDraw(draw.lotteryDrawNum, mode);
  const unknown = (reason: string): PrizeQuote => ({ amount: null, source: 'unknown', ruleId: rule?.id || 'unsupported', reason });
  if (!rule) return unknown('期号没有可验证的适用规则');
  if (level === 0) return { amount: 0, source: mode === 'historical' ? 'rule' : 'simulation', ruleId: rule.id };
  if (level < 1 || level > rule.levels) return unknown('奖级与规则不匹配');
  const ratio = options.additional ? rule.additional[level] || 0 : 0;
  const published = mode === 'historical' && draw.provenance?.provider === 'sporttery' ? draw.prizes?.[level] : undefined;
  const basic = parseAmount(published?.basic);
  let amount = basic != null && basic > 0 ? basic : null;
  let source: PrizeSource = amount != null ? 'announcement' : 'rule';
  if (amount == null) {
    amount = rule.fixed[level] ?? null;
    if (rule.id === 'dlt-2026' && level >= 3) {
      const pool = parseAmount(draw.poolBalanceBeforeDraw ?? options.previousPool);
      if (pool == null) return unknown('缺少开奖前奖池或本期单注奖金');
      amount = dlt2026TierAmounts(pool)[level - 3];
    }
  }
  if (amount != null && rule.fixed[level] != null && amount !== rule.fixed[level]) {
    amount = rule.fixed[level]; source = 'rule';
  }
  if (amount == null) return unknown('缺少本期浮动奖公告金额');
  if (ratio) {
    const announcedAdditional = parseAmount(published?.additional);
    // Invalid API add-on values must not override the legally defined proportion.
    const expected = Math.floor(amount * Math.round(ratio * 100) / 100);
    const extra = announcedAdditional != null && announcedAdditional > 0 && Math.abs(announcedAdditional - expected) <= 1
      ? announcedAdditional : expected;
    if (source === 'announcement' && extra !== announcedAdditional) source = 'derived';
    amount += extra;
  }
  return { amount, source: mode === 'current_simulation' ? 'simulation' : source, ruleId: rule.id };
}
export const prizeSourceLabel: Record<PrizeSource, string> = { announcement: '本期公告', rule: '当期规则', derived: '公告及追加规则', unknown: '金额待补齐', simulation: '现行规则模拟' };
