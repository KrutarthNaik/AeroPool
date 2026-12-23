import type { NextFunction, Request, Response } from "express";

export interface RateLimiterOptions {
  windowMs: number;
  maxAttempts: number;
  keyPrefix: string;
  message?: string;
  maxBuckets?: number;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

/**
 * Creates a configurable in-memory fixed-window rate limiter middleware
 * with bounded memory via expired-bucket pruning.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, BucketEntry>();
  const maxBuckets = options.maxBuckets ?? 10_000;

  function pruneIfNeeded(now: number): void {
    if (buckets.size < maxBuckets) return;
    for (const [k, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }
    while (buckets.size >= maxBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    const now = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const key = `${options.keyPrefix}:${clientIp}`;

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      pruneIfNeeded(now);
      const resetAt = now + options.windowMs;
      buckets.set(key, { count: 1, resetAt });
      res.setHeader("X-RateLimit-Limit", String(options.maxAttempts));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, options.maxAttempts - 1)));
      next();
      return;
    }

    if (existing.count >= options.maxAttempts) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.setHeader("X-RateLimit-Limit", String(options.maxAttempts));
      res.setHeader("X-RateLimit-Remaining", "0");
      res.status(429).json({
        success: false,
        error: {
          code: "RATE_LIMITED",
          message:
            options.message ??
            `Too many requests. Please retry in ${retryAfterSeconds} seconds.`,
        },
      });
      return;
    }

    existing.count += 1;
    res.setHeader("X-RateLimit-Limit", String(options.maxAttempts));
    res.setHeader(
      "X-RateLimit-Remaining",
      String(Math.max(0, options.maxAttempts - existing.count)),
    );
    next();
  };
}
