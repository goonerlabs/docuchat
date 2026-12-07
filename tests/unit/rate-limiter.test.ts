import { describe, expect, it } from "vitest";
import { ipKey, slidingWindowResult } from "../../src/lib/rate-limiter.js";

// The arithmetic of the sliding window, with no Redis.
const minute = 60_000;

describe("slidingWindowResult", () => {
  it("weights the previous window by the part still inside the last 60 s", () => {
    // 15 s into this window: 45/60 of the previous window counts. 80 x 0.75 + 30 = 90.
    const r = slidingWindowResult({ limit: 100, windowMs: minute, elapsed: 15_000, previous: 80, current: 30, allowed: true });
    expect(r.remaining).toBe(10);
    expect(r.resetSeconds).toBe(45);
  });

  it("no boundary burst: 100 requests at the end of a window still count at the start of the next", () => {
    // 1 s into the new window, previous = 100: used = 100 x 59/60 = 98.3 -> only 1 more.
    const r = slidingWindowResult({ limit: 100, windowMs: minute, elapsed: 1000, previous: 100, current: 1, allowed: true });
    expect(r.remaining).toBe(0);
  });

  it("refused: Retry-After = the time until the previous window slides out enough", () => {
    // limit 10, current 5, previous 10, elapsed 0: used 15. Allowed when 10 x w + 6 <= 10 -> w <= 0.4,
    // that is at elapsed 36 s.
    const r = slidingWindowResult({ limit: 10, windowMs: minute, elapsed: 0, previous: 10, current: 5, allowed: false });
    expect(r.allowed).toBe(false);
    expect(r.retryAfterSeconds).toBe(36);
    expect(r.remaining).toBe(0);
  });

  it("refused with a full current window: wait for the next window and a part of it", () => {
    // limit 10, current 10, 50 s in: 10 s to the next window, then 10 x w + 1 <= 10 -> w <= 0.9 -> 6 s more.
    const r = slidingWindowResult({ limit: 10, windowMs: minute, elapsed: 50_000, previous: 0, current: 10, allowed: false });
    expect(r.retryAfterSeconds).toBe(16);
  });

  it("Retry-After is a whole number of seconds and at least 1", () => {
    const r = slidingWindowResult({ limit: 10, windowMs: minute, elapsed: 59_999, previous: 0, current: 10, allowed: false });
    expect(Number.isInteger(r.retryAfterSeconds)).toBe(true);
    expect(r.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});

describe("ipKey", () => {
  it("IPv4 and IPv4-mapped IPv6 give the same key", () => {
    expect(ipKey("203.0.113.7")).toBe("203.0.113.7");
    expect(ipKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("IPv6: each address in one /64 network gives the same key", () => {
    expect(ipKey("2001:db8:abcd:12:1::1")).toBe("2001:db8:abcd:12::/64");
    expect(ipKey("2001:db8:abcd:12:ffff:ffff:ffff:ffff")).toBe("2001:db8:abcd:12::/64");
    expect(ipKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipKey("2001:db8:abcd:13::1")).not.toBe(ipKey("2001:db8:abcd:12::1"));
  });

  it("no IP gives one shared key, not an empty one", () => {
    expect(ipKey(undefined)).toBe("unknown");
  });
});
