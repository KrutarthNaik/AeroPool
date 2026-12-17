import type { NextFunction, Request, Response } from "express";

export interface RateLimiterOptions {
  windowMs: number;
  maxAttempts: number;
  keyPrefix: string;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

/**
 * Creates a configurable in-memory fixed-window rate limiter middleware.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, BucketEntry>();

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
          message: `Too many authentication attempts. Please retry in ${retryAfterSeconds} seconds.`,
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
