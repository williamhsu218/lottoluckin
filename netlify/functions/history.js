import { handleHistoryRequest } from '../../src/server/http-handlers.js';

export default async function handler(req) {
  return handleHistoryRequest(req);
}

export const config = {
  path: '/api/lottery/history',
};
