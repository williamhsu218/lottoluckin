import { handleAiGenerateRequest } from '../../src/server/http-handlers.js';

export const config = {
  maxDuration: 30,
};

async function readRequestBody(req) {
  if (req.body !== undefined) {
    return typeof req.body === 'string' || req.body instanceof Buffer
      ? req.body
      : JSON.stringify(req.body);
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function toWebRequest(req) {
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

  const method = req.method || 'GET';
  const body = method === 'GET' || method === 'HEAD'
    ? undefined
    : await readRequestBody(req);

  return new Request(`${protocol}://${host}${req.url || '/api/ai/generate'}`, {
    method,
    headers,
    body,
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
  await sendWebResponse(res, await handleAiGenerateRequest(await toWebRequest(req)));
}
