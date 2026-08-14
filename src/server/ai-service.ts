import { generateAiDraws as generateAiDrawsCore } from './ai-core.js';
import type { AiGenerateRequest, AiPostProcess } from '../shared/ai';
import type { DrawSet } from '../shared/lottery';

export type AiGenerateResult = {
  draws: DrawSet[];
  source: 'custom_llm' | 'gemini' | 'coverage_engine';
  strategyVersion?: string;
  postProcess: AiPostProcess;
};

export async function generateAiDraws(input: AiGenerateRequest): Promise<AiGenerateResult> {
  return generateAiDrawsCore(input) as Promise<AiGenerateResult>;
}
