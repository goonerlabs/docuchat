import { getCacheRedis } from "../lib/cache.js";
import { appEvents, safeListener } from "../lib/events.js";
import { logger } from "../lib/logger.js";
import { ipKey } from "../lib/rate-limiter.js";
import { AUTH_EVENTS, type LoginFailedEvent } from "./auth.events.js";

// Security listeners (week 4 day 2, lesson 2.4).

export const SECURITY_EVENTS = {
  SUSPICIOUS_ACTIVITY: "security:suspicious-activity",
} as const;

export type SuspiciousActivityEvent = {
  kind: "document-scraping" | "login-failures" | "prompt-injection";
  userId?: string;
  ip?: string;
  fingerprint?: string;
  count: number;
};

export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
export const LOGIN_FAILURE_WARN_AT = 5;

// Count the failed logins of each IP in a 15-minute window.
// INCR is atomic: 10 failures at the same moment give 1, 2, ... 10, never two "3"s. A read,
// +1 and a write from Node would lose counts when two requests read the same old value.
// The key is the IP. (The lesson uses deviceInfo, which is the User-Agent: an attacker changes
// it on each request, and many real users share one.)
appEvents.on(
  AUTH_EVENTS.LOGIN_FAILED,
  safeListener<LoginFailedEvent>("login-failure-counter", async (data) => {
    const ip = ipKey(data.ip);
    const key = `login-failures:${ip}`;
    const replies = await getCacheRedis().multi().incr(key).expire(key, LOGIN_FAILURE_WINDOW_SECONDS, "NX").exec();
    const failures = Number(replies?.[0]?.[1] ?? 0);
    if (failures >= LOGIN_FAILURE_WARN_AT) {
      // Credential stuffing or brute force. authLimiter refuses this IP after 10 attempts.
      appEvents.emit(SECURITY_EVENTS.SUSPICIOUS_ACTIVITY, {
        kind: "login-failures",
        ip,
        count: failures,
      } satisfies SuspiciousActivityEvent);
    }
  }),
);

// Today: a warning in the log (an alert rule on this event name pages a person).
// Later: drop the user to a tighter limit, or suspend the account for a manual review.
appEvents.on(
  SECURITY_EVENTS.SUSPICIOUS_ACTIVITY,
  safeListener<SuspiciousActivityEvent>("suspicious-activity-warning", (data) => {
    logger.warn({ event: SECURITY_EVENTS.SUSPICIOUS_ACTIVITY, ...data });
  }),
);
