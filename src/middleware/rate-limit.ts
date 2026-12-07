import type { NextFunction, Request, Response } from "express";
import type { Redis } from "ioredis";
import { getCacheRedis } from "../lib/cache.js";
import { config } from "../lib/config.js";
import { TooManyRequestsError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { rateLimitRejections } from "../lib/metrics.js";
import { hitSlidingWindow, ipKey } from "../lib/rate-limiter.js";

// Redis-backed rate limiting (week 4 day 2). The counters are in Redis, not in memory:
// with 3 API instances and in-memory counters, each client would get 3x the limit.

export type Tier = "free" | "pro" | "enterprise";

// Tier = HOW MUCH (the plan you pay for). Role = WHAT you may do. The tier is in the access token.
export const TIER_LIMITS = {
  api: { free: 100, pro: 500, enterprise: 2000 }, // each 15 minutes
  upload: { free: 5, pro: 50, enterprise: 500 }, // each hour
  chat: { free: 10, pro: 30, enterprise: 100 }, // each minute
} as const satisfies Record<string, Record<Tier, number>>;

const tierOf = (req: Request): Tier => {
  const tier = req.user?.tier;
  return tier === "pro" || tier === "enterprise" ? tier : "free";
};

type LimiterOptions = {
  /** Part of the Redis key, so two limiters never share a counter. */
  name: string;
  windowMs: number;
  limit: number | ((req: Request) => number);
  /** Whose counter: the user ID after authentication, the IP before it. */
  key: (req: Request) => string;
  message: string;
  /** For tests: another Redis client. */
  redis?: () => Redis;
};

export function createRateLimiter(options: LimiterOptions) {
  const redis = options.redis ?? getCacheRedis;

  return async (req: Request, res: Response, next: NextFunction) => {
    if (!config.RATE_LIMIT_ENABLED) return next();

    const limit = typeof options.limit === "function" ? options.limit(req) : options.limit;
    let result;
    try {
      result = await hitSlidingWindow(redis(), `${options.name}:${options.key(req)}`, limit, options.windowMs);
    } catch (err) {
      // FAIL OPEN: if Redis is down, serve the request without a limit. A short time with no
      // limit is better than an API that refuses every user. The error log alerts us.
      logger.error({ event: "rate-limit:redis-failed", limiter: options.name, err: (err as Error).message });
      return next();
    }

    // Limiters stack (general + upload). The client sees the TIGHTER one: we overwrite the
    // headers only if this limiter has fewer requests left.
    const shown = res.locals.rateLimitRemaining as number | undefined;
    if (shown === undefined || result.remaining <= shown) {
      res.locals.rateLimitRemaining = result.remaining;
      res.set({
        "RateLimit-Limit": String(result.limit),
        "RateLimit-Remaining": String(result.remaining),
        "RateLimit-Reset": String(result.resetSeconds),
      });
    }

    if (!result.allowed) {
      // Retry-After in SECONDS: the same header that our HTTP client reads (week 3 day 4).
      res.set("Retry-After", String(result.retryAfterSeconds));
      rateLimitRejections.inc({ limiter: options.name });
      logger.warn({ event: "rate-limit:refused", limiter: options.name, key: options.key(req), limit });
      throw new TooManyRequestsError(options.message, result.retryAfterSeconds);
    }
    next();
  };
}

const byUser = (req: Request) => (req.user ? `user:${req.user.id}` : `ip:${ipKey(req.ip)}`);
const byIp = (req: Request) => `ip:${ipKey(req.ip)}`;

// Login and register: the user is not known yet, so the key is the IP. The same for each tier.
export const authLimiter = createRateLimiter({
  name: "auth",
  windowMs: 15 * 60 * 1000,
  limit: 10,
  key: byIp,
  message: "Too many auth attempts. Please try again later.",
});

// Each authenticated route. It runs AFTER authenticate, so it knows the user and the tier.
// (The lesson mounts it on app.use("/api/v1") BEFORE authenticate: then req.user is always
// empty, each user is counted by IP and gets the "free" limit.)
export const apiLimiter = createRateLimiter({
  name: "api",
  windowMs: 15 * 60 * 1000,
  limit: (req) => TIER_LIMITS.api[tierOf(req)],
  key: byUser,
  message: "Rate limit exceeded. Please slow down.",
});

// Uploads: each one starts a processing job (and embeddings later). Their own, tighter budget.
export const uploadLimiter = createRateLimiter({
  name: "upload",
  windowMs: 60 * 60 * 1000,
  limit: (req) => TIER_LIMITS.upload[tierOf(req)],
  key: byUser,
  message: "Upload limit reached. Please try again later.",
});

// Chat: each message will call the LLM (money). A short window and a small budget.
export const chatLimiter = createRateLimiter({
  name: "chat",
  windowMs: 60 * 1000,
  limit: (req) => TIER_LIMITS.chat[tierOf(req)],
  key: byUser,
  message: "Too many queries. Please slow down.",
});
