import { handleHistoryRequest } from '../../src/server/http-handlers.js';

export const config = {
  maxDuration: 30,
};

function toWebRequest(req) {
  const protocol = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers.host || 'localhost';
  const headers = new Headers();

  Object.entries(req.headers).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach(item => headers.append(key, item));
    } else if (value !== undefined) {
      headers.set(key, String(value));
    }
  });

  return new Request(`${protocol}://${host}${req.url || '/api/lottery/history'}`, {
    method: req.method || 'GET',
    headers,
  });
}

async function sendWebResponse(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.end(await response.text());
}

export default async function handler(req, res) {
  await sendWebResponse(res, await handleHistoryRequest(toWebRequest(req)));
}
