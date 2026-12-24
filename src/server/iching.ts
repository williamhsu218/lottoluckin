import { createHash, randomBytes } from 'node:crypto';

/**
 * 易经模式：只用“起卦”生成随机种子，号码本身仍是均匀随机抽样。
 * 卦象不参与任何号码加权，因此每注中奖概率与随机模式完全相同。
 */
export const ICHING_STRATEGY_VERSION = 'iching-seeded-uniform-v1';
export const ICHING_ENTROPY_BYTES = 32;

/** 八卦（爻自下而上，阳 = 1）。 */
const TRIGRAMS = ['坤', '震', '坎', '兑', '艮', '离', '巽', '乾'] as const;
// index = bottom*1 + middle*2 + top*4 → 坤000 震100 坎010 兑110 艮001 离101 巽011 乾111
const TRIGRAM_BY_BITS: Record<number, (typeof TRIGRAMS)[number]> = {
  0b000: '坤', 0b001: '震', 0b010: '坎', 0b011: '兑', 0b100: '艮', 0b101: '离', 0b110: '巽', 0b111: '乾',
};
const KING_WEN_ORDER = ['乾', '震', '坎', '艮', '坤', '巽', '离', '兑'] as const;
/** 文王卦序：KING_WEN_TABLE[上卦][下卦]，顺序同 KING_WEN_ORDER。 */
const KING_WEN_TABLE: number[][] = [
  [1, 25, 6, 33, 12, 44, 13, 10],
  [34, 51, 40, 62, 16, 32, 55, 54],
  [5, 3, 29, 39, 8, 48, 63, 60],
  [26, 27, 4, 52, 23, 18, 22, 41],
  [11, 24, 7, 15, 2, 46, 36, 19],
  [9, 42, 59, 53, 20, 57, 37, 61],
  [14, 21, 64, 56, 35, 50, 30, 38],
  [43, 17, 47, 31, 45, 28, 49, 58],
];
export const HEXAGRAM_NAMES = [
  '乾', '坤', '屯', '蒙', '需', '讼', '师', '比', '小畜', '履', '泰', '否', '同人', '大有', '谦', '豫',
  '随', '蛊', '临', '观', '噬嗑', '贲', '剥', '复', '无妄', '大畜', '颐', '大过', '坎', '离', '咸', '恒',
  '遁', '大壮', '晋', '明夷', '家人', '睽', '蹇', '解', '损', '益', '夬', '姤', '萃', '升', '困', '井',
  '革', '鼎', '震', '艮', '渐', '归妹', '丰', '旅', '巽', '兑', '涣', '节', '中孚', '小过', '既济', '未济',
] as const;

export type HexagramCast = {
  /** 六爻自下而上，取值 6（老阴）/ 7（少阳）/ 8（少阴）/ 9（老阳）。 */
  lines: number[];
  number: number;
  name: string;
  upper: string;
  lower: string;
  /** 动爻位置（1–6，自下而上）。 */
  changingLines: number[];
  /** 之卦（动爻变化后的卦）；无动爻时为 null。 */
  changed: { number: number; name: string } | null;
};

function trigramOf(bits: number[]): (typeof TRIGRAMS)[number] {
  return TRIGRAM_BY_BITS[bits[0] + bits[1] * 2 + bits[2] * 4];
}

export function hexagramFromYang(yang: number[]): { number: number; name: string; upper: string; lower: string } {
  if (yang.length !== 6 || yang.some(bit => bit !== 0 && bit !== 1)) throw new Error('卦象必须是六个阴阳爻');
  const lower = trigramOf(yang.slice(0, 3));
  const upper = trigramOf(yang.slice(3, 6));
  const number = KING_WEN_TABLE[KING_WEN_ORDER.indexOf(upper)][KING_WEN_ORDER.indexOf(lower)];
  return { number, name: HEXAGRAM_NAMES[number - 1], upper, lower };
}

/** 三钱法：每爻抛三枚钱（背 = 3，字 = 2），共用 18 个熵比特。 */
export function castHexagram(entropy: Uint8Array): HexagramCast {
  if (entropy.length < 3) throw new Error('起卦熵不足');
  const bit = (index: number) => (entropy[index >> 3] >> (index & 7)) & 1;
  const lines = Array.from({ length: 6 }, (_, line) =>
    [0, 1, 2].reduce((sum, coin) => sum + (bit(line * 3 + coin) ? 3 : 2), 0));
  const yang = lines.map(value => (value === 7 || value === 9 ? 1 : 0));
  const changingLines = lines.flatMap((value, index) => (value === 6 || value === 9 ? [index + 1] : []));
  const base = hexagramFromYang(yang);
  const changed = changingLines.length
    ? (() => {
      const next = hexagramFromYang(lines.map(value => (value === 9 ? 0 : value === 6 ? 1 : value === 7 ? 1 : 0)));
      return { number: next.number, name: next.name };
    })()
    : null;
  return { lines, ...base, changingLines, changed };
}

/** 以种子驱动的确定性均匀随机数流：SHA-256(seed ‖ counter)，每 8 字节取 53 位得到 [0, 1)。 */
export function createSeededUniformRandom(seed: Uint8Array): () => number {
  let counter = 0;
  let block = Buffer.alloc(0);
  let offset = 0;
  return () => {
    if (offset + 8 > block.length) {
      const counterBytes = Buffer.alloc(8);
      counterBytes.writeBigUInt64BE(BigInt(counter++));
      block = createHash('sha256').update(seed).update(counterBytes).digest();
      offset = 0;
    }
    const value = block.readBigUInt64BE(offset) >> 11n;
    offset += 8;
    return Number(value) / 2 ** 53;
  };
}

export type IChingSeed = { cast: HexagramCast; random: () => number; seedDigest: string };

/** 起卦并派生号码随机流。entropy 缺省时使用 crypto.randomBytes。 */
export function castIChingSeed(entropy: Uint8Array = randomBytes(ICHING_ENTROPY_BYTES)): IChingSeed {
  const cast = castHexagram(entropy);
  const seed = createHash('sha256')
    .update('lottoluck-iching-v1')
    .update(entropy)
    .update(Uint8Array.from(cast.lines))
    .digest();
  return { cast, random: createSeededUniformRandom(seed), seedDigest: seed.toString('hex').slice(0, 12) };
}

export function describeCast(cast: HexagramCast): string {
  const base = `第${cast.number}卦 ${cast.name}（${cast.upper}上${cast.lower}下）`;
  return cast.changed
    ? `${base} · 动爻 ${cast.changingLines.join('、')} · 之卦 ${cast.changed.name}`
    : `${base} · 无动爻`;
}
