import { PACKAGES, getPackagePurchaseOptions, type DrawSet, type PackageDef } from './lottery';

export type CustomPurchaseType = 'p_1' | 'p_5' | 'p_18' | 'p_28' | 'p_36' | 'p_58' | 'p_66' | 'p_88' | 'compound';

export type CustomPurchaseOption = {
  id: CustomPurchaseType;
  name: string;
  description: string;
  example: string;
  supportsAdditional: boolean;
};

export type ParsedCustomPurchase = {
  draws: DrawSet[];
  ticketType: CustomPurchaseType;
  packageId?: string;
  packageName: string;
  price: number;
  additional: boolean;
  standardLines: number;
};

export const MAX_CUSTOM_STANDARD_LINES = 5_000;

const packageExamples: Record<Exclude<CustomPurchaseType, 'compound'>, string> = {
  p_1: '01 08 16 24 31 + 03 09',
  p_5: '每行 1 注，共输入 5 行',
  p_18: '先输入 6 行 5+2，再输入 1 行 5+3',
  p_28: '先输入 8 行 5+2，再输入 1 行 6+2',
  p_36: '先输入 8 行 5+2，再输入 1 行 5+5',
  p_58: '先输入 8 行 5+2，再输入 1 行 7+2',
  p_66: '输入 5 行 5+2、1 行 6+3、1 行 5+5',
  p_88: '输入 5 行 5+2、1 行 7+2、1 行 6+3',
};

export const CUSTOM_PURCHASE_OPTIONS: CustomPurchaseOption[] = [
  ...PACKAGES.map(pkg => ({
    id: pkg.id as Exclude<CustomPurchaseType, 'compound'>,
    name: pkg.name,
    description: pkg.desc,
    example: packageExamples[pkg.id as Exclude<CustomPurchaseType, 'compound'>],
    supportsAdditional: getPackagePurchaseOptions(pkg).length > 1,
  })),
  {
    id: 'compound',
    name: '自选复式票',
    description: '每组至少前区多于 5 个或后区多于 2 个，按组合数计费',
    example: '01 05 09 13 22 31 + 03 08 11',
    supportsAdditional: true,
  },
];

function combinationCount(total: number, selected: number) {
  if (selected < 0 || selected > total) return 0;
  let result = 1;
  for (let index = 1; index <= selected; index += 1) {
    result = (result * (total - selected + index)) / index;
  }
  return Math.round(result);
}

export function getDrawLineCount(draw: DrawSet) {
  return combinationCount(draw.front.length, 5) * combinationCount(draw.back.length, 2);
}

function parseZone(value: string, maximum: number, lineNumber: number, label: string) {
  const normalized = value.trim().replace(/[，,、\s]+/g, ' ');
  if (!normalized || !/^[\d ]+$/.test(normalized)) {
    throw new Error(`第 ${lineNumber} 行${label}格式无法识别，请只输入号码并用空格或逗号分隔`);
  }
  const numbers = normalized.split(' ').filter(Boolean).map(Number);
  if (numbers.some(number => !Number.isInteger(number) || number < 1 || number > maximum)) {
    throw new Error(`第 ${lineNumber} 行${label}号码须在 1-${maximum} 之间`);
  }
  if (new Set(numbers).size !== numbers.length) {
    throw new Error(`第 ${lineNumber} 行${label}不能包含重复号码`);
  }
  return numbers.sort((left, right) => left - right);
}

function parseInputLines(value: string) {
  const lines = String(value || '')
    .split(/\r?\n|[；;]/)
    .map(line => line.trim())
    .filter(Boolean);

  if (lines.length === 0) throw new Error('请至少输入一组票面号码');

  return lines.map((rawLine, index): DrawSet => {
    const lineNumber = index + 1;
    const line = rawLine.replace(/^\s*(?:#\s*\d+|(?:第\s*)?\d+\s*(?:注\s*[:：、.]?|[.、:：)]))\s*/, '');
    const separator = line.match(/\s*(?:\+|[|｜]|后区\s*[:：]?)\s*/);
    if (!separator || separator.index == null) {
      throw new Error(`第 ${lineNumber} 行缺少“+”，请按“前区 + 后区”输入`);
    }
    const frontText = line.slice(0, separator.index);
    const backText = line.slice(separator.index + separator[0].length);
    if (/\+|[|｜]|后区\s*[:：]?/.test(backText)) {
      throw new Error(`第 ${lineNumber} 行分区符过多，每行只能包含一组“前区 + 后区”`);
    }
    const front = parseZone(frontText, 35, lineNumber, '前区');
    const back = parseZone(backText, 12, lineNumber, '后区');
    if (front.length < 5) throw new Error(`第 ${lineNumber} 行前区至少需要 5 个号码`);
    if (back.length < 2) throw new Error(`第 ${lineNumber} 行后区至少需要 2 个号码`);
    return { front, back };
  });
}

function describeStructures(structures: Map<string, number>) {
  return [...structures.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'zh-CN', { numeric: true }))
    .map(([signature, count]) => `${signature} 共 ${count} 组`)
    .join('，');
}

function getStructures(draws: DrawSet[]) {
  const structures = new Map<string, number>();
  draws.forEach(draw => {
    const signature = `${draw.front.length}+${draw.back.length}`;
    structures.set(signature, (structures.get(signature) || 0) + 1);
  });
  return structures;
}

function validatePackageStructure(draws: DrawSet[], pkg: PackageDef) {
  const expected = new Map<string, number>();
  pkg.configs.forEach(config => {
    const signature = `${config.f}+${config.b}`;
    expected.set(signature, (expected.get(signature) || 0) + config.count);
  });
  const actual = getStructures(draws);
  const signatures = new Set([...expected.keys(), ...actual.keys()]);
  const matches = [...signatures].every(signature => expected.get(signature) === actual.get(signature));
  if (!matches) {
    throw new Error(`${pkg.name}需要：${describeStructures(expected)}；当前识别为：${describeStructures(actual)}`);
  }
}

export function parseCustomPurchase({
  ticketType,
  value,
  additional = false,
}: {
  ticketType: CustomPurchaseType;
  value: string;
  additional?: boolean;
}): ParsedCustomPurchase {
  const draws = parseInputLines(value);
  const standardLines = draws.reduce((sum, draw) => sum + getDrawLineCount(draw), 0);
  if (standardLines > MAX_CUSTOM_STANDARD_LINES) {
    throw new Error(`当前复式共折算 ${standardLines} 注，超过单次录入上限 ${MAX_CUSTOM_STANDARD_LINES} 注`);
  }

  if (ticketType === 'compound') {
    if (draws.some(draw => getDrawLineCount(draw) <= 1)) {
      throw new Error('复式票每组至少需要前区多于 5 个或后区多于 2 个号码');
    }
    return {
      draws,
      ticketType,
      packageName: additional ? '自选复式票·追加' : '自选复式票',
      price: standardLines * (additional ? 3 : 2),
      additional,
      standardLines,
    };
  }

  const pkg = PACKAGES.find(item => item.id === ticketType);
  if (!pkg) throw new Error('无法识别所选票型');
  validatePackageStructure(draws, pkg);
  const purchaseOptions = getPackagePurchaseOptions(pkg);
  const selectedOption = purchaseOptions.find(option => option.additional === additional);
  if (!selectedOption) throw new Error(`${pkg.name}当前仅支持普通投注`);

  return {
    draws,
    ticketType,
    packageId: pkg.id,
    packageName: selectedOption.packageName,
    price: selectedOption.price,
    additional: selectedOption.additional,
    standardLines,
  };
}
