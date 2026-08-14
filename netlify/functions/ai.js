import { handleAiGenerateRequest } from '../../src/server/http-handlers.js';

export default async function handler(req) {
  return handleAiGenerateRequest(req);
}

export const config = {
  path: '/api/ai/generate',
};
