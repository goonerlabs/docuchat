import { isIPv4 } from "node:net";
import type { Redis } from "ioredis";

// The SLIDING WINDOW COUNTER algorithm (week 4 day 2, lesson 2.1).
//
// A fixed window (count per minute, reset at :00) lets a client send 100 requests at 0:59 and
// 100 more at 1:00: 200 in two seconds. The sliding window counts "the last 60 seconds" instead.
// We keep only TWO counters (this window and the previous one) and weight the previous one by
// the part of it that is still inside the last 60 seconds:
//
//   used = previous x (window - elapsed) / window + current
//
// Example: limit 100, 15 s into this window, previous = 80, current = 30:
//   used = 80 x 45/60 + 30 = 90  -> allowed (10 left).
//
// The read, the check and the INCR are ONE Lua script: Redis runs a script alone, so two
// requests at the same moment can never both take the last place (no read-then-write race).
const SLIDING_WINDOW_SCRIPT = `
local current = tonumber(redis.call("GET", KEYS[1]) or "0")
local previous = tonumber(redis.call("GET", KEYS[2]) or "0")
local limit = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local elapsed = tonumber(ARGV[3])
if previous * (windowMs - elapsed) / windowMs + current + 1 > limit then
  return {0, current, previous}
end
current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], windowMs * 2)
end
return {1, current, previous}
`;

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the current window ends (allowed), or until the next request is allowed (refused). */
  resetSeconds: number;
  /** Only for a refused request: the seconds to wait (the Retry-After header). */
  retryAfterSeconds: number;
};

type WindowState = { limit: number; windowMs: number; elapsed: number; current: number; previous: number; allowed: boolean };

// The pure arithmetic, apart from Redis, so a unit test can check each case.
export function slidingWindowResult(s: WindowState): RateLimitResult {
  const weight = (s.windowMs - s.elapsed) / s.windowMs;
  const used = s.previous * weight + s.current;
  const remaining = Math.max(0, Math.floor(s.limit - used));
  if (s.allowed) {
    return { allowed: true, limit: s.limit, remaining, resetSeconds: Math.ceil((s.windowMs - s.elapsed) / 1000), retryAfterSeconds: 0 };
  }
  const waitMs = msUntilAllowed(s);
  const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
  return { allowed: false, limit: s.limit, remaining: 0, resetSeconds: retryAfterSeconds, retryAfterSeconds };
}

// When does "previous x weight + current + 1 <= limit" become true?
function msUntilAllowed({ limit, windowMs, elapsed, current, previous }: WindowState): number {
  if (current + 1 <= limit && previous > 0) {
    // In THIS window: wait until enough of the previous window has slid out.
    const maxWeight = (limit - current - 1) / previous;
    return Math.max(0, windowMs * (1 - maxWeight) - elapsed);
  }
  // This window alone is full: wait for the next window, where "current" becomes "previous".
  const toNextWindow = windowMs - elapsed;
  const maxWeight = current > 0 ? (limit - 1) / current : 1;
  return toNextWindow + Math.max(0, windowMs * (1 - maxWeight));
}

/** Count one request for `id`. Throws if Redis fails (the caller decides what to do). */
export async function hitSlidingWindow(
  redis: Redis,
  id: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const windowIndex = Math.floor(now / windowMs);
  const elapsed = now - windowIndex * windowMs;
  const [allowed, current, previous] = (await redis.eval(
    SLIDING_WINDOW_SCRIPT,
    2,
    `rl:${id}:${windowIndex}`,
    `rl:${id}:${windowIndex - 1}`,
    limit,
    windowMs,
    elapsed,
  )) as [number, number, number];
  return slidingWindowResult({ limit, windowMs, elapsed, current, previous, allowed: allowed === 1 });
}

/**
 * The rate-limit key for an IP address.
 * IPv4: the address. IPv6: the /64 network. One IPv6 customer usually gets a full /64
 * (18 quintillion addresses), so a key per address lets a client take a new address for each request.
 */
export function ipKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIPv4(v4)) return v4;
  const [head = "", tail = ""] = ip.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail ? tail.split(":") : [];
  const zeros = Array(Math.max(0, 8 - headParts.length - tailParts.length)).fill("0");
  const full = ip.includes("::") ? [...headParts, ...zeros, ...tailParts] : headParts;
  return `${full
    .slice(0, 4)
    .map((p) => p.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
