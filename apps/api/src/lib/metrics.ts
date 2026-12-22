import type { NextFunction, Request, Response } from "express";

/**
 * Lightweight in-process HTTP metrics (requests, 5xx errors, average latency
 * since boot). Surfaced read-only to Rebench Intelligence as genuine
 * application-performance signals; counters reset on process restart which
 * the snapshot makes explicit via `startedAt`.
 */
interface MetricsState {
  startedAt: Date;
  requests: number;
  errors5xx: number;
  totalDurationMs: number;
}

const state: MetricsState = {
  startedAt: new Date(),
  requests: 0,
  errors5xx: 0,
  totalDurationMs: 0,
};

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  res.on("finish", () => {
    state.requests += 1;
    state.totalDurationMs += Date.now() - start;
    if (res.statusCode >= 500) state.errors5xx += 1;
  });
  next();
}

export function metricsSnapshot(): {
  startedAt: string;
  uptimeSeconds: number;
  requests: number;
  errors5xx: number;
  avgDurationMs: number;
} {
  return {
    startedAt: state.startedAt.toISOString(),
    uptimeSeconds: Math.round((Date.now() - state.startedAt.getTime()) / 1000),
    requests: state.requests,
    errors5xx: state.errors5xx,
    avgDurationMs: state.requests ? Math.round((state.totalDurationMs / state.requests) * 10) / 10 : 0,
  };
}
