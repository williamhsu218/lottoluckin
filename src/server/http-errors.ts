import type { ErrorRequestHandler, RequestHandler } from 'express';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const asyncHandler = (handler: RequestHandler): RequestHandler => (req, res, next) => {
  Promise.resolve().then(() => handler(req, res, next)).catch(next);
};

export const apiErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return void res.status(error.status).json({ error: error.message });
  if (error?.type === 'entity.too.large') return void res.status(413).json({ error: '请求数据过大，备份上限为 32 MB' });
  if (error?.type === 'entity.parse.failed') return void res.status(400).json({ error: '请求 JSON 格式无效' });
  const code = typeof error?.code === 'string' ? error.code : '';
  if (['22P02', '22003', '22007', '22008', '23514'].includes(code)) {
    return void res.status(400).json({ error: '请求字段格式或范围无效' });
  }
  if (code === '23505') return void res.status(409).json({ error: '记录已存在，请刷新后重试' });
  const unavailable = /^(08|53|57)/.test(code) || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH'].includes(code)
    || /connection|connect timeout|pool.*closed|database.*unavailable/i.test(String(error?.message || ''));
  // Do not log SQL parameters, credentials, provider response bodies or record data.
  console.error('API request failed', { code: code || 'INTERNAL_ERROR' });
  res.status(unavailable ? 503 : 500).json({ error: unavailable ? '数据库暂时不可用，请稍后重试' : '操作未完成，请稍后重试' });
};

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw new HttpError(400, '记录 ID 无效');
  return value;
}

export function integerParam(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new HttpError(400, '分页参数必须为整数');
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new HttpError(400, '分页参数超出范围');
  return number;
}
