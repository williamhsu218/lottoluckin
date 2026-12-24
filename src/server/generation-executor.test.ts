import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeCoveragePortfolio,
  expandPortfolio,
  standardLineKey,
} from '../shared/coverage-core';
import { PACKAGES } from '../shared/lottery';
import {
  createGenerationExecutor,
  createInlineGenerationExecutor,
  type GenerationExecutor,
} from './generation-executor';
import { HttpError } from './http-errors';

const getPackage = (id: string) => {
  const pkg = PACKAGES.find(item => item.id === id);
  if (!pkg) throw new Error(`Missing package ${id}`);
  return pkg;
};

function makeDataWorkerUrl(source: string): URL {
  return new URL(`data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`);
}

const slowWorkerUrl = makeDataWorkerUrl(`
import { parentPort, threadId } from 'node:worker_threads';

parentPort.on('message', (message) => {
  const pkgId = message.payload?.pkg?.id;
  const delayMs = pkgId === 'hang' ? 60_000 : pkgId === 'fast' ? 0 : 120;
  setTimeout(() => {
    parentPort.postMessage({
      id: message.id,
      ok: true,
      result: {
        draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
        source: 'random_engine',
        sourceDetail: String(threadId),
        strategyVersion: 'test-worker-v1',
        postProcess: {
          requestedCount: 1,
          candidateCount: 1,
          acceptedAiCount: 0,
          supplementedCount: 0,
          relaxedOverlapCount: 0,
        },
      },
    });
  }, delayMs);
});
`);

const trackedExecutors: GenerationExecutor[] = [];
const track = (executor: GenerationExecutor) => {
  trackedExecutors.push(executor);
  return executor;
};

afterEach(async () => {
  while (trackedExecutors.length > 0) {
    const executor = trackedExecutors.pop();
    if (executor) await executor.close().catch(() => {});
  }
});

describe('generation-executor', () => {
  it('executes generate (stats), analyze, and reroll in a real worker thread', async () => {
    const executor = track(createGenerationExecutor());
    const pkg = getPackage('p_18');

    const generated = await executor.generate({
      mode: 'stats',
      pkg,
      results: [],
      objective: 'any_prize',
    });

    expect(generated.source).toBe('coverage_engine');
    expect(generated.postProcess.coverage?.probability?.anyPrizeMethod).toBe('exact');
    expect(generated.postProcess.coverage?.internalDuplicateLineCount).toBe(0);
    expect(generated.postProcess.coverage?.uniqueStandardLineCount).toBe(
      generated.postProcess.coverage?.standardLineCount,
    );

    const analyzed = await executor.analyze({
      draws: generated.draws,
      excludedDraws: [],
      objective: 'any_prize',
    });
    const inlineAnalysis = analyzeCoveragePortfolio({
      draws: generated.draws,
      excludedDraws: [],
      objective: 'any_prize',
    });
    expect(analyzed).toEqual(inlineAnalysis);

    const locked = generated.draws[0];
    const excluded = [generated.draws[1]];
    const fixedDraws = generated.draws.map((_, index) => (index === 0 ? locked : null));
    const rerolled = await executor.reroll({
      pkg,
      excludedDraws: excluded,
      fixedDraws,
    });
    expect(rerolled).toHaveLength(generated.draws.length);
    expect(rerolled[0]).toEqual(locked);
    const rerolledKeys = expandPortfolio(rerolled).map(standardLineKey);
    expect(new Set(rerolledKeys).size).toBe(rerolledKeys.length);
    const excludedKeys = new Set(expandPortfolio(excluded).map(standardLineKey));
    for (const key of rerolledKeys) {
      expect(excludedKeys.has(key)).toBe(false);
    }
  }, 30_000);

  it('keeps the main event loop responsive during p_66 exact-coverage generation', async () => {
    const executor = track(createGenerationExecutor());
    let ticks = 0;
    const heartbeat = setInterval(() => {
      ticks += 1;
    }, 10);

    try {
      const result = await executor.generate({
        mode: 'stats',
        pkg: getPackage('p_66'),
        results: [],
        objective: 'any_prize',
      });
      expect(result.source).toBe('coverage_engine');
      expect(result.postProcess.coverage?.probability?.anyPrizeMethod).toBe('exact');
      expect(result.postProcess.coverage?.internalDuplicateLineCount).toBe(0);
      expect(ticks).toBeGreaterThanOrEqual(2);
    } finally {
      clearInterval(heartbeat);
    }
  }, 30_000);

  it('rejects overflow tasks immediately with HttpError 503 when queue exceeds maxQueueSize', async () => {
    const executor = track(
      createGenerationExecutor({
        maxQueueSize: 1,
        taskTimeoutMs: 5_000,
        workerUrl: slowWorkerUrl,
        execArgv: [],
      }),
    );
    const pkg = getPackage('p_1');

    const active = executor.generate({ mode: 'random', pkg, results: [] });
    const queued = executor.generate({ mode: 'random', pkg, results: [] });
    const overflow = executor.generate({ mode: 'random', pkg, results: [] });

    await expect(overflow).rejects.toMatchObject({
      status: 503,
    });
    await expect(overflow).rejects.toBeInstanceOf(HttpError);

    const [first, second] = await Promise.all([active, queued]);
    expect(first.draws).toHaveLength(1);
    expect(second.draws).toHaveLength(1);
  });

  it('times out stuck tasks with HttpError 504, terminates the worker, and recovers on respawn', async () => {
    const executor = track(
      createGenerationExecutor({
        taskTimeoutMs: 250,
        workerUrl: slowWorkerUrl,
        execArgv: [],
      }),
    );
    const fastPkg = { ...getPackage('p_1'), id: 'fast' };
    const hangPkg = { ...getPackage('p_1'), id: 'hang' };

    const stuckPromise = executor.generate({ mode: 'random', pkg: hangPkg, results: [] });
    await expect(stuckPromise).rejects.toBeInstanceOf(HttpError);
    await expect(stuckPromise).rejects.toMatchObject({ status: 504 });

    const recovered = await executor.generate({ mode: 'random', pkg: fastPkg, results: [] });
    expect(recovered.draws).toHaveLength(1);
    expect(recovered.source).toBe('random_engine');

    // A second timeout followed by recovery should use a distinct worker threadId.
    const secondStuck = executor.generate({ mode: 'random', pkg: hangPkg, results: [] });
    await expect(secondStuck).rejects.toMatchObject({ status: 504 });

    const recoveredAgain = await executor.generate({ mode: 'random', pkg: fastPkg, results: [] });
    expect(recoveredAgain.sourceDetail).not.toBe(recovered.sourceDetail);
  });

  it('rejects active, queued, and subsequent tasks with HttpError 503 on close()', async () => {
    const executor = createGenerationExecutor({
      maxQueueSize: 2,
      taskTimeoutMs: 10_000,
      workerUrl: slowWorkerUrl,
      execArgv: [],
    });
    const hangPkg = { ...getPackage('p_1'), id: 'hang' };

    const active = executor.generate({ mode: 'random', pkg: hangPkg, results: [] });
    const queued = executor.generate({ mode: 'random', pkg: hangPkg, results: [] });

    const closePromise = executor.close();
    await expect(active).rejects.toBeInstanceOf(HttpError);
    await expect(active).rejects.toMatchObject({ status: 503 });
    await expect(queued).rejects.toBeInstanceOf(HttpError);
    await expect(queued).rejects.toMatchObject({ status: 503 });
    await expect(closePromise).resolves.toBeUndefined();

    const afterClose = executor.generate({ mode: 'random', pkg: getPackage('p_1'), results: [] });
    await expect(afterClose).rejects.toBeInstanceOf(HttpError);
    await expect(afterClose).rejects.toMatchObject({ status: 503 });
  });

  it('supports inline execution without spawning a worker thread', async () => {
    const executor = track(createInlineGenerationExecutor());
    const pkg = getPackage('p_5');

    const generated = await executor.generate({ mode: 'random', pkg, results: [] });
    expect(generated.draws).toHaveLength(5);
    expect(generated.source).toBe('random_engine');

    const analyzed = await executor.analyze({ draws: generated.draws, objective: 'any_prize' });
    expect(analyzed.probability?.anyPrizeMethod).toBe('exact');

    const rerolled = await executor.reroll({
      pkg,
      fixedDraws: [generated.draws[0], null, null, null, null],
    });
    expect(rerolled[0]).toEqual(generated.draws[0]);
  });

  it('only reconstructs HttpError for integer HTTP error statuses in 400..599', async () => {
    const errorWorkerUrl = makeDataWorkerUrl(`
      import { parentPort } from 'node:worker_threads';
      parentPort.on('message', (message) => {
        const statusMap = {
          s_200: 200,
          s_399: 399,
          s_600: 600,
          s_float: 400.5,
          s_nan: Number.NaN,
          s_409: 409,
        };
        const pkgId = message.payload?.pkg?.id;
        parentPort.postMessage({
          id: message.id,
          ok: false,
          error: {
            message: 'worker failure ' + pkgId,
            status: statusMap[pkgId],
          },
        });
      });
    `);
    const executor = track(
      createGenerationExecutor({
        workerUrl: errorWorkerUrl,
        execArgv: [],
      }),
    );

    for (const invalidId of ['s_200', 's_399', 's_600', 's_float', 's_nan']) {
      let caught: unknown;
      try {
        await executor.generate({ mode: 'random', pkg: { ...getPackage('p_1'), id: invalidId }, results: [] });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(HttpError);
      expect((caught as Error).message).toBe(`worker failure ${invalidId}`);
    }

    await expect(
      executor.generate({ mode: 'random', pkg: { ...getPackage('p_1'), id: 's_409' }, results: [] }),
    ).rejects.toMatchObject({
      status: 409,
      message: 'worker failure s_409',
    });
  });
});
