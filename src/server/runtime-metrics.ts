import type { RequestHandler } from 'express';
import { performance } from 'node:perf_hooks';
export function createRuntimeMetrics() {
  let count = 0, errors = 0, inFlight = 0, totalMs = 0, maxMs = 0;
  const buckets = { under100ms:0, under500ms:0, under2000ms:0, over2000ms:0 };
  const middleware: RequestHandler = (_req,res,next) => {
    const start = performance.now(); inFlight++;
    let finished = false;
    const finish = () => {
      if (finished) return; finished=true; inFlight--;count++;
      const ms = performance.now()-start;totalMs+=ms;maxMs=Math.max(maxMs,ms);
      if (res.statusCode>=500) errors++;
      buckets[ms<100?'under100ms':ms<500?'under500ms':ms<2000?'under2000ms':'over2000ms']++;
    };
    res.once('finish',finish);res.once('close',finish);next();
  };
  return { middleware, snapshot: () => ({ uptimeSeconds: Math.floor(process.uptime()), rssBytes:process.memoryUsage().rss,
    apiRequests:count,apiErrors:errors,inFlight,meanLatencyMs:count?Math.round(totalMs/count):0,maxLatencyMs:Math.round(maxMs),latencyBuckets:{...buckets} }) };
}
