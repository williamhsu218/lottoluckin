import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  analyzeCoveragePortfolio,
  generateRandomDraws,
  type CoverageObjective,
} from '../shared/coverage-core';
import type { GenerateRequest } from '../shared/generation';
import type { DrawSet, PackageDef } from '../shared/lottery';
import { generateDraws, type GenerateResult } from './generation-core';
import type { WorkerRequest, WorkerResponse } from './generation-worker';
import { HttpError } from './http-errors';

export const DEFAULT_MAX_QUEUE_SIZE = 8;
export const DEFAULT_TASK_TIMEOUT_MS = 30_000;

export type AnalyzeTaskInput = {
  draws: DrawSet[];
  excludedDraws?: DrawSet[];
  objective?: CoverageObjective;
  probabilitySampleSize?: number;
};

export type RerollTaskInput = {
  pkg: PackageDef;
  excludedDraws?: DrawSet[];
  fixedDraws: Array<DrawSet | null>;
};

export type GenerationExecutor = {
  generate(input: GenerateRequest): Promise<GenerateResult>;
  analyze(input: AnalyzeTaskInput): Promise<ReturnType<typeof analyzeCoveragePortfolio>>;
  reroll(input: RerollTaskInput): Promise<DrawSet[]>;
  close(): Promise<void>;
};

export type GenerationExecutorOptions = {
  maxQueueSize?: number;
  taskTimeoutMs?: number;
  workerUrl?: URL;
  execArgv?: string[];
};

type WorkerTask =
  | { type: 'generate'; payload: GenerateRequest }
  | { type: 'analyze'; payload: AnalyzeTaskInput }
  | { type: 'reroll'; payload: RerollTaskInput };

type PendingTask = WorkerTask & {
  id: number;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

function resolveTsWorkerExecArgv(): string[] {
  try {
    // tsx's default `--import tsx` only registers its ESM loader on the main
    // thread under Node 22. Registering via `tsx/esm/api` works inside Worker
    // threads across Node 20/22/24/26 on Linux, macOS, and Windows.
    const require = createRequire(import.meta.url);
    const tsxApiUrl = pathToFileURL(require.resolve('tsx/esm/api')).href;
    const preload = `import { register } from ${JSON.stringify(tsxApiUrl)}; register();`;
    return [
      '--import',
      `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`,
    ];
  } catch {
    return ['--import', 'tsx'];
  }
}

function resolveWorkerConfig(options: GenerationExecutorOptions): {
  workerUrl: URL;
  execArgv: string[];
} {
  if (options.workerUrl) {
    return {
      workerUrl: options.workerUrl,
      execArgv: options.execArgv ?? [],
    };
  }
  if (import.meta.url.endsWith('.js') || import.meta.url.endsWith('.mjs')) {
    return {
      workerUrl: new URL('./generation-worker.js', import.meta.url),
      execArgv: options.execArgv ?? [],
    };
  }
  return {
    workerUrl: new URL('./generation-worker.ts', import.meta.url),
    execArgv: options.execArgv ?? resolveTsWorkerExecArgv(),
  };
}

function clearTaskTimer(task: PendingTask): void {
  if (task.timer !== null) {
    clearTimeout(task.timer);
    task.timer = null;
  }
}

function isHttpErrorStatus(status: unknown): status is number {
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599;
}

function toWorkerError(response: Extract<WorkerResponse, { ok: false }>): Error {
  if (isHttpErrorStatus(response.error.status)) {
    return new HttpError(response.error.status, response.error.message);
  }
  return new Error(response.error.message);
}

function buildWorkerRequest(task: PendingTask): WorkerRequest {
  if (task.type === 'generate') {
    return { id: task.id, type: 'generate', payload: task.payload };
  }
  if (task.type === 'analyze') {
    return { id: task.id, type: 'analyze', payload: task.payload };
  }
  return { id: task.id, type: 'reroll', payload: task.payload };
}

/** Run CPU-intensive lottery generation and coverage analysis on an isolated worker thread. */
export function createGenerationExecutor(options: GenerationExecutorOptions = {}): GenerationExecutor {
  const maxQueueSize = Math.max(0, options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE);
  const taskTimeoutMs = Math.max(1, options.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS);
  const { workerUrl, execArgv } = resolveWorkerConfig(options);

  let worker: Worker | null = null;
  let activeTask: PendingTask | null = null;
  let closed = false;
  let nextTaskId = 1;
  const queue: PendingTask[] = [];
  const pendingTerminations = new Set<Promise<void>>();

  function trackTermination(instance: Worker): Promise<void> {
    const termination = instance.terminate().then(
      () => undefined,
      () => undefined,
    );
    pendingTerminations.add(termination);
    void termination.finally(() => {
      pendingTerminations.delete(termination);
    });
    return termination;
  }

  function rejectActiveTask(reason: unknown): void {
    if (!activeTask) return;
    const task = activeTask;
    activeTask = null;
    clearTaskTimer(task);
    task.reject(reason);
  }

  function ensureWorker(): Worker {
    if (worker) return worker;
    const instance = new Worker(workerUrl, { execArgv });
    worker = instance;

    instance.on('message', (response: WorkerResponse) => {
      if (worker !== instance || !activeTask || activeTask.id !== response.id) return;
      const task = activeTask;
      activeTask = null;
      clearTaskTimer(task);
      if (response.ok) {
        task.resolve(response.result);
      } else {
        task.reject(toWorkerError(response));
      }
      pump();
    });

    instance.on('error', (error: unknown) => {
      if (worker !== instance) return;
      worker = null;
      trackTermination(instance);
      rejectActiveTask(error instanceof Error ? error : new Error(String(error)));
      pump();
    });

    instance.on('exit', (code: number) => {
      if (worker !== instance) return;
      worker = null;
      rejectActiveTask(new Error(`Generation worker exited unexpectedly (code ${code})`));
      pump();
    });

    return instance;
  }

  function pump(): void {
    if (closed || activeTask !== null || queue.length === 0) return;
    const task = queue.shift()!;
    activeTask = task;

    let currentWorker: Worker;
    try {
      currentWorker = ensureWorker();
    } catch (error) {
      activeTask = null;
      task.reject(error);
      pump();
      return;
    }

    task.timer = setTimeout(() => {
      if (activeTask !== task) return;
      activeTask = null;
      clearTaskTimer(task);
      const stuckWorker = worker;
      worker = null;
      if (stuckWorker) {
        trackTermination(stuckWorker);
      }
      task.reject(new HttpError(504, '号码计算超时，请稍后重试'));
      pump();
    }, taskTimeoutMs);

    try {
      currentWorker.postMessage(buildWorkerRequest(task));
    } catch (error) {
      if (activeTask === task) {
        activeTask = null;
        clearTaskTimer(task);
        task.reject(error);
      }
      pump();
    }
  }

  function enqueue<T>(taskSpec: WorkerTask): Promise<T> {
    if (closed) {
      return Promise.reject(new HttpError(503, '服务正在关闭'));
    }
    if (activeTask !== null && queue.length >= maxQueueSize) {
      return Promise.reject(new HttpError(503, '计算队列繁忙，请稍后重试'));
    }

    return new Promise<T>((resolve, reject) => {
      const task: PendingTask = {
        ...taskSpec,
        id: nextTaskId,
        resolve: value => resolve(value as T),
        reject,
        timer: null,
      };
      nextTaskId += 1;
      queue.push(task);
      pump();
    });
  }

  return {
    generate(input) {
      return enqueue<GenerateResult>({ type: 'generate', payload: input });
    },
    analyze(input) {
      return enqueue<ReturnType<typeof analyzeCoveragePortfolio>>({ type: 'analyze', payload: input });
    },
    reroll(input) {
      return enqueue<DrawSet[]>({ type: 'reroll', payload: input });
    },
    async close() {
      closed = true;
      rejectActiveTask(new HttpError(503, '服务正在关闭'));
      while (queue.length > 0) {
        const queued = queue.shift()!;
        clearTaskTimer(queued);
        queued.reject(new HttpError(503, '服务正在关闭'));
      }
      if (worker) {
        const current = worker;
        worker = null;
        trackTermination(current);
      }
      await Promise.allSettled(Array.from(pendingTerminations));
    },
  };
}

/** Execute lottery generation tasks synchronously inside the current process for lightweight tests. */
export function createInlineGenerationExecutor(): GenerationExecutor {
  return {
    async generate(input) {
      return generateDraws(input);
    },
    async analyze(input) {
      return analyzeCoveragePortfolio(input);
    },
    async reroll(input) {
      return generateRandomDraws(input);
    },
    async close() {
      // No worker thread to terminate.
    },
  };
}
