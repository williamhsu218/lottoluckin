import { parentPort } from 'node:worker_threads';
import {
  analyzeCoveragePortfolio,
  generateRandomDraws,
  type CoverageObjective,
} from '../shared/coverage-core';
import type { GenerateRequest } from '../shared/generation';
import type { DrawSet, PackageDef } from '../shared/lottery';
import { generateDraws } from './generation-core';

export type WorkerRequest =
  | { id: number; type: 'generate'; payload: GenerateRequest }
  | {
      id: number;
      type: 'analyze';
      payload: {
        draws: DrawSet[];
        excludedDraws?: DrawSet[];
        objective?: CoverageObjective;
        probabilitySampleSize?: number;
      };
    }
  | {
      id: number;
      type: 'reroll';
      payload: {
        pkg: PackageDef;
        excludedDraws?: DrawSet[];
        fixedDraws: Array<DrawSet | null>;
      };
    };

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: { message: string; status?: number } };

if (!parentPort) {
  throw new Error('generation-worker must run inside a worker thread');
}

const port = parentPort;

port.on('message', (message: WorkerRequest) => {
  try {
    let result: unknown;
    if (message.type === 'generate') {
      result = generateDraws(message.payload);
    } else if (message.type === 'analyze') {
      result = analyzeCoveragePortfolio(message.payload);
    } else if (message.type === 'reroll') {
      result = generateRandomDraws(message.payload);
    } else {
      throw new Error('Unknown generation worker task type');
    }
    const response: WorkerResponse = { id: message.id, ok: true, result };
    port.postMessage(response);
  } catch (error) {
    const rawStatus =
      error instanceof Error && 'status' in error ? error.status : undefined;
    const status =
      typeof rawStatus === 'number' &&
      Number.isInteger(rawStatus) &&
      rawStatus >= 400 &&
      rawStatus <= 599
        ? rawStatus
        : undefined;
    const response: WorkerResponse = {
      id: message.id,
      ok: false,
      error: {
        message: error instanceof Error ? error.message : '号码计算失败',
        ...(status !== undefined ? { status } : {}),
      },
    };
    port.postMessage(response);
  }
});
