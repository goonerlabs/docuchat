import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Redis } from "ioredis";
import { getCacheRedis } from "../lib/cache.js";
import { appEvents } from "../lib/events.js";
import { logger } from "../lib/logger.js";
import { ipKey } from "../lib/rate-limiter.js";

// API abuse detection (week 4 day 2, lesson 2.3).
// Rate limiting controls the VOLUME. Abuse detection looks at the BEHAVIOUR: a user who reads
// 60 different documents in 5 minutes stays under the volume limit, but looks like a scraper.

export const SECURITY_EVENTS = {
  SUSPICIOUS_ACTIVITY: "security:suspicious-activity",
} as const;

export type SuspiciousActivityEvent = {
  kind: "document-scraping" | "login-failures";
  userId?: string;
  ip: string;
  fingerprint?: string;
  count: number;
};

/**
 * A request fingerprint: a hash of the IP and some headers. It is harder to change than the
 * IP alone, so one machine that uses many accounts gets the same value.
 * It is NOT a rate-limit key: each header comes from the client, and a new User-Agent on
 * each request would give a new, empty counter. We use it only as a signal in the logs.
 */
export function attachFingerprint(req: Request, _res: Response, next: NextFunction) {
  const signals = [
    ipKey(req.ip),
    req.headers["user-agent"] ?? "",
    req.headers["accept-language"] ?? "",
    req.headers["accept-encoding"] ?? "",
  ];
  req.fingerprint = crypto.createHash("sha256").update(signals.join("|")).digest("hex").slice(0, 16);
  next();
}

type TrackOptions = { maxUniqueDocuments: number; windowSeconds: number; redis?: () => Redis };

/**
 * Counts the DIFFERENT documents that a user opens in a window (a Redis SET: the same document
 * twice counts once; SCARD gives the size without reading the members).
 * Mount it on GET /documents/:id AFTER validate: only there is req.params.id known and checked.
 * (The lesson mounts it at app level, where req.params is still empty.)
 */
export function trackDocumentAccess(options: TrackOptions = { maxUniqueDocuments: 50, windowSeconds: 300 }) {
  const redis = options.redis ?? getCacheRedis;

  return async (req: Request, _res: Response, next: NextFunction) => {
    const userId = req.user?.id;
    const documentId = req.params.id;
    if (!userId || typeof documentId !== "string") return next();

    try {
      const key = `abuse:doc-access:${userId}`;
      // One round trip, in one MULTI. EXPIRE NX: the window starts at the FIRST access and does
      // not move with each new access (the lesson's EXPIRE would keep the set alive for ever).
      const replies = await redis().multi().sadd(key, documentId).expire(key, options.windowSeconds, "NX").scard(key).exec();
      const count = Number(replies?.[2]?.[1] ?? 0);
      // Signal ONCE, when the count first goes over the limit, not on each next request.
      if (count === options.maxUniqueDocuments + 1) {
        appEvents.emit(SECURITY_EVENTS.SUSPICIOUS_ACTIVITY, {
          kind: "document-scraping",
          userId,
          ip: ipKey(req.ip),
          fingerprint: req.fingerprint,
          count,
        } satisfies SuspiciousActivityEvent);
      }
    } catch (err) {
      // Detection is a side job. It never blocks a read.
      logger.warn({ event: "abuse:track-failed", err: (err as Error).message });
    }
    next();
  };
}
