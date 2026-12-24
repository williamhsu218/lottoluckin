import { describe, expect, it } from 'vitest';
import { parseCustomPurchase, type CustomPurchaseType } from './custom-purchase';

const line = (frontCount: number, backCount: number, prefix = '') => {
  const front = Array.from({ length: frontCount }, (_, index) => String(index + 1).padStart(2, '0')).join(' ');
  const back = Array.from({ length: backCount }, (_, index) => String(index + 1).padStart(2, '0')).join(' ');
  return `${prefix}${front} + ${back}`;
};

const packageCases: Array<{
  ticketType: CustomPurchaseType;
  value: string;
  groups: number;
  standardLines: number;
  price: number;
}> = [
  { ticketType: 'p_1', value: line(5, 2), groups: 1, standardLines: 1, price: 2 },
  { ticketType: 'p_5', value: Array.from({ length: 5 }, () => line(5, 2)).join('\n'), groups: 5, standardLines: 5, price: 10 },
  { ticketType: 'p_18', value: [...Array.from({ length: 6 }, () => line(5, 2)), line(5, 3)].join('\n'), groups: 7, standardLines: 9, price: 18 },
  { ticketType: 'p_28', value: [...Array.from({ length: 8 }, () => line(5, 2)), line(6, 2)].join('\n'), groups: 9, standardLines: 14, price: 28 },
  { ticketType: 'p_36', value: [...Array.from({ length: 8 }, () => line(5, 2)), line(5, 5)].join('\n'), groups: 9, standardLines: 18, price: 36 },
  { ticketType: 'p_58', value: [...Array.from({ length: 8 }, () => line(5, 2)), line(7, 2)].join('\n'), groups: 9, standardLines: 29, price: 58 },
  { ticketType: 'p_66', value: [...Array.from({ length: 5 }, () => line(5, 2)), line(6, 3), line(5, 5)].join('\n'), groups: 7, standardLines: 33, price: 66 },
  { ticketType: 'p_88', value: [...Array.from({ length: 5 }, () => line(5, 2)), line(7, 2), line(6, 3)].join('\n'), groups: 7, standardLines: 44, price: 88 },
];

describe('custom purchased-ticket parsing', () => {
  it.each(packageCases)('validates $ticketType against its exact ticket structure', testCase => {
    const result = parseCustomPurchase(testCase);
    expect(result.draws).toHaveLength(testCase.groups);
    expect(result.standardLines).toBe(testCase.standardLines);
    expect(result.price).toBe(testCase.price);
    expect(result.additional).toBe(false);
  });

  it('accepts line labels, commas and alternate front/back separators', () => {
    const result = parseCustomPurchase({
      ticketType: 'p_1',
      value: '第 1 注：01，02，03，04，05 ｜ 01、02',
    });
    expect(result.draws).toEqual([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]);
  });

  it('supports additional pricing for standard tickets', () => {
    const result = parseCustomPurchase({ ticketType: 'p_5', value: packageCases[1].value, additional: true });
    expect(result.packageName).toBe('标准5注·追加');
    expect(result.price).toBe(15);
    expect(result.additional).toBe(true);
  });

  it.each(packageCases)('records additional cost and metadata for $ticketType', testCase => {
    const result = parseCustomPurchase({ ...testCase, additional: true });
    expect(result.price).toBe(testCase.standardLines * 3);
    expect(result.standardLines).toBe(testCase.standardLines);
    expect(result.packageId).toBe(testCase.ticketType);
    expect(result.packageName).toMatch(/·追加$/);
    expect(result.additional).toBe(true);
  });

  it('rejects incomplete new packages and accepts mixed group order on manual entry', () => {
    expect(() => parseCustomPurchase({ ticketType: 'p_36', value: line(5, 5) })).toThrow('36元套票需要');
    const full = packageCases.find(testCase => testCase.ticketType === 'p_66')!;
    expect(() => parseCustomPurchase({ ticketType: 'p_66', value: full.value.replace(line(5, 5), line(5, 3)) })).toThrow('66元套票需要');
    expect(parseCustomPurchase({ ticketType: 'p_66', value: full.value.split('\n').reverse().join('\n'), additional: true }).price).toBe(99);
  });

  it('calculates compound standard lines and purchase price', () => {
    const result = parseCustomPurchase({ ticketType: 'compound', value: line(6, 3), additional: true });
    expect(result.standardLines).toBe(18);
    expect(result.price).toBe(54);
    expect(result.packageName).toBe('自选复式票·追加');
  });

  it('rejects a package whose group structures do not match', () => {
    expect(() => parseCustomPurchase({ ticketType: 'p_28', value: line(6, 2) }))
      .toThrow('28元套票需要');
  });

  it('rejects standard lines when the compound type is selected', () => {
    expect(() => parseCustomPurchase({ ticketType: 'compound', value: line(5, 2) }))
      .toThrow('复式票每组至少需要');
  });

  it('rejects duplicate and out-of-range numbers', () => {
    expect(() => parseCustomPurchase({ ticketType: 'p_1', value: '01 01 03 04 05 + 01 02' }))
      .toThrow('前区不能包含重复号码');
    expect(() => parseCustomPurchase({ ticketType: 'p_1', value: '01 02 03 04 36 + 01 02' }))
      .toThrow('前区号码须在 1-35 之间');
  });

  it('caps pathological compound tickets before they reach ledger matching', () => {
    expect(() => parseCustomPurchase({ ticketType: 'compound', value: line(20, 8) }))
      .toThrow('超过单次录入上限');
  });
});
