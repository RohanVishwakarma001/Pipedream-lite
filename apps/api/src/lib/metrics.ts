import { createHistogram, type RecordableHistogram } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';
import { log } from './log';

const byRoute = new Map<string, RecordableHistogram>();

/** The route's pattern, never the real path: webhook URLs contain a secret key. */
function routeOf(req: Request) {
  if (!req.route && !req.baseUrl) return 'unmatched';
  return `${req.method} ${req.baseUrl}${req.route?.path ?? ''}`;
}

/** Times every request and logs the slow and failed ones as they happen. */
export function trackRequests(req: Request, res: Response, next: NextFunction) {
  const start = performance.now();
  res.on('finish', () => {
    const ms = Math.round(performance.now() - start);
    const route = routeOf(req);
    let histogram = byRoute.get(route);
    if (!histogram) byRoute.set(route, (histogram = createHistogram()));
    histogram.record(Math.max(1, ms));
    const line = { route, status: res.statusCode, ms };
    if (res.statusCode >= 500) log.error(line, 'request failed');
    else if (ms >= 1_000) log.warn(line, 'slow request');
    else log.debug(line, 'request');
  });
  next();
}

/** Latency per route since the last call. */
export function takeLatency() {
  const rows = [...byRoute].map(([route, h]) => ({
    route, count: h.count, p50: h.percentile(50), p95: h.percentile(95), max: h.max,
  }));
  byRoute.clear();
  return rows;
}

/** Logs p95 latency for each route that had traffic, once a minute. */
export function startLatencyReports(everyMs = 60_000) {
  const timer = setInterval(() => {
    for (const row of takeLatency()) log.info(row, 'latency');
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
