import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  COVERAGE_STRATEGY_VERSION,
  buildProbabilityReceipt,
  createSeededRandom,
  generateCoverageDraws,
  generateRandomDraws,
  portfolioDiagnostics,
} from '../src/shared/coverage-core';
import { PACKAGES } from '../src/shared/lottery';

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const replicates = positiveInteger(process.env.PROBABILITY_VALIDATION_REPLICATES, 8);
const sampleSize = positiveInteger(process.env.PROBABILITY_VALIDATION_SAMPLE_SIZE, 32_768);
const candidatePortfolios = positiveInteger(process.env.PROBABILITY_VALIDATION_CANDIDATES, 32);
const baseSeed = positiveInteger(process.env.PROBABILITY_VALIDATION_SEED, 20260917);
const packageVersion = JSON.parse(await readFile('package.json', 'utf8')).version;
const outputPath = path.resolve(process.argv[2] || `releases/${packageVersion}-probability-validation.json`);

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function metric(values: number[]) {
  return {
    mean: mean(values),
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

const packages = [];
for (let packageIndex = 0; packageIndex < PACKAGES.length; packageIndex += 1) {
  const pkg = PACKAGES[packageIndex];
  const samples = {
    randomAny: [] as number[],
    optimizedAny: [] as number[],
    randomMajor: [] as number[],
    optimizedMajor: [] as number[],
    randomMultiAny: [] as number[],
    optimizedMultiAny: [] as number[],
    randomMultiMajor: [] as number[],
    optimizedMultiMajor: [] as number[],
  };

  for (let replicate = 0; replicate < replicates; replicate += 1) {
    const seed = baseSeed + packageIndex * 100_003 + replicate * 1_009;
    const randomDraws = generateRandomDraws({ pkg, random: createSeededRandom(seed) });
    const randomDiagnostics = portfolioDiagnostics(randomDraws);
    if (randomDiagnostics.internalDuplicateLineCount || randomDiagnostics.externalDuplicateLineCount) {
      throw new Error(`${pkg.id} random portfolio contains duplicate standard lines`);
    }
    const randomReceipt = buildProbabilityReceipt(randomDraws, [], sampleSize);

    const any = generateCoverageDraws({
      pkg,
      random: createSeededRandom(seed + 101),
      objective: 'any_prize',
      candidatePortfolios,
      probabilitySampleSize: sampleSize,
    });
    const major = generateCoverageDraws({
      pkg,
      random: createSeededRandom(seed + 202),
      objective: 'major_prize',
      candidatePortfolios,
      probabilitySampleSize: sampleSize,
    });
    const multi = generateCoverageDraws({
      pkg,
      random: createSeededRandom(seed + 303),
      objective: 'multi_prize',
      candidatePortfolios,
      probabilitySampleSize: sampleSize,
    });
    [any, major, multi].forEach(result => {
      if (result.diagnostics.internalDuplicateLineCount || result.diagnostics.externalDuplicateLineCount) {
        throw new Error(`${pkg.id} optimized portfolio contains duplicate standard lines`);
      }
    });

    samples.randomAny.push(randomReceipt.ticketAnyPrizeEstimate);
    samples.optimizedAny.push(any.diagnostics.probability!.ticketAnyPrizeEstimate);
    samples.randomMajor.push(randomReceipt.ticketMajorPrizeProbability);
    samples.optimizedMajor.push(major.diagnostics.probability!.ticketMajorPrizeProbability);
    samples.randomMultiAny.push(randomReceipt.ticketMultiAnyPrizeEstimate);
    samples.optimizedMultiAny.push(multi.diagnostics.probability!.ticketMultiAnyPrizeEstimate);
    samples.randomMultiMajor.push(randomReceipt.ticketMultiMajorProbability);
    samples.optimizedMultiMajor.push(multi.diagnostics.probability!.ticketMultiMajorProbability);
  }

  const randomAny = metric(samples.randomAny);
  const optimizedAny = metric(samples.optimizedAny);
  const randomMajor = metric(samples.randomMajor);
  const optimizedMajor = metric(samples.optimizedMajor);
  const randomMultiAny = metric(samples.randomMultiAny);
  const optimizedMultiAny = metric(samples.optimizedMultiAny);
  const randomMultiMajor = metric(samples.randomMultiMajor);
  const optimizedMultiMajor = metric(samples.optimizedMultiMajor);
  const singleLineEquivalent = pkg.price / 2 === 1;
  const acceptance = {
    anyPrizeNotRegressed: singleLineEquivalent || optimizedAny.mean > randomAny.mean,
    majorPrizeNotRegressed: optimizedMajor.mean + Number.EPSILON >= randomMajor.mean,
    multiPrizeNotRegressed: singleLineEquivalent || optimizedMultiAny.mean > randomMultiAny.mean,
  };
  packages.push({
    packageId: pkg.id,
    packageName: pkg.name,
    standardLineCount: pkg.price / 2,
    anyPrize: {
      random: randomAny,
      optimized: optimizedAny,
      absoluteLift: optimizedAny.mean - randomAny.mean,
      relativeLift: randomAny.mean ? optimizedAny.mean / randomAny.mean - 1 : 0,
      method: 'exact union count for all current prize conditions',
    },
    majorPrize: {
      random: randomMajor,
      optimized: optimizedMajor,
      absoluteLift: optimizedMajor.mean - randomMajor.mean,
      relativeLift: randomMajor.mean ? optimizedMajor.mean / randomMajor.mean - 1 : 0,
      method: 'exact union count for prize levels 1-3',
    },
    multiPrize: {
      anyPrizeRandom: randomMultiAny,
      anyPrizeOptimized: optimizedMultiAny,
      anyPrizeAbsoluteLift: optimizedMultiAny.mean - randomMultiAny.mean,
      majorPrizeRandom: randomMultiMajor,
      majorPrizeOptimized: optimizedMultiMajor,
      majorPrizeAbsoluteLift: optimizedMultiMajor.mean - randomMultiMajor.mean,
    },
    acceptance: {
      ...acceptance,
      passed: Object.values(acceptance).every(Boolean),
    },
  });
}

const failedPackages = packages.filter(item => !item.acceptance.passed).map(item => item.packageId);
if (failedPackages.length) {
  throw new Error(`Probability validation regressed for: ${failedPackages.join(', ')}`);
}

const report = {
  version: packageVersion,
  strategyVersion: COVERAGE_STRATEGY_VERSION,
  generatedAt: new Date().toISOString(),
  replicates,
  sampleSize,
  candidatePortfolios,
  baseSeed,
  disclaimer: 'Structural probability comparison under the official uniform draw model; it does not predict future winning numbers.',
  acceptancePassed: true,
  packages,
};
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report));
