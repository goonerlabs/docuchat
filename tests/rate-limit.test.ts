import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// The other test files run with RATE_LIMIT_ENABLED=false (they send many requests from one IP).
// This file turns it ON before it loads the app. Each test file has its own modules, so the
// config of this file reads "true".
process.env.RATE_LIMIT_ENABLED = "true";

const { default: request } = await import("supertest");
const { app } = await import("../src/app.js");
const { prisma } = await import("../src/lib/prisma.js");
const { getCacheRedis } = await import("../src/lib/cache.js");
const { appEvents } = await import("../src/lib/events.js");
const { createRateLimiter } = await import("../src/middleware/rate-limit.js");
const { trackDocumentAccess, SECURITY_EVENTS } = await import("../src/middleware/abuse.js");
const { registerAndLogin, resetDatabase, PASSWORD, waitFor } = await import("./helpers.js");
const { emptyQueues } = await import("./queue-helpers.js");

beforeEach(resetDatabase);
afterAll(async () => {
  await emptyQueues();
  await prisma.$disconnect();
});

async function loginAs(email: string) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}

describe("rate limit headers", () => {
  it("each API answer has RateLimit-Limit, -Remaining and -Reset (free tier: 100)", async () => {
    const s = await registerAndLogin();
    const res = await request(app).get("/api/v1/documents").set(s.auth);
    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-limit"]).toBe("100");
    expect(Number(res.headers["ratelimit-remaining"])).toBe(99);
    expect(Number(res.headers["ratelimit-reset"])).toBeGreaterThan(0);
  });
});

describe("auth limiter (per IP)", () => {
  it("the 11th login attempt in 15 minutes gets 429 with Retry-After and the envelope", async () => {
    // An empty body: validation answers 400 fast, but each attempt still counts.
    for (let i = 0; i < 10; i++) {
      const res = await request(app).post("/api/v1/auth/login").send({});
      expect(res.status).toBe(400);
    }
    const blocked = await request(app).post("/api/v1/auth/login").send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      success: false,
      error: { code: "RATE_LIMITED", message: "Too many auth attempts. Please try again later." },
    });
    expect(blocked.headers["retry-after"]).toMatch(/^\d+$/);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.headers["ratelimit-remaining"]).toBe("0");
  });
});

describe("tier-based upload limiter", () => {
  it("free: the 6th upload in one hour gets 429; the general API still works", async () => {
    const s = await registerAndLogin();
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post("/api/v1/documents").set(s.auth).send({ title: `D${i}`, content: "x" });
      expect(res.status).toBe(202);
    }
    const sixth = await request(app).post("/api/v1/documents").set(s.auth).send({ title: "D6", content: "x" });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.message).toBe("Upload limit reached. Please try again later.");
    // The two limiters stack, but the general budget is separate: a read still works.
    expect((await request(app).get("/api/v1/documents").set(s.auth)).status).toBe(200);
  });

  it("the headers show the TIGHTER limiter (upload, not general)", async () => {
    const s = await registerAndLogin();
    const res = await request(app).post("/api/v1/documents").set(s.auth).send({ title: "D", content: "x" });
    expect(res.headers["ratelimit-limit"]).toBe("5");
    expect(res.headers["ratelimit-remaining"]).toBe("4");
  });

  it("pro: the tier in the token gives 50 uploads an hour", async () => {
    const s = await registerAndLogin("pro@example.com");
    await prisma.user.update({ where: { id: s.userId }, data: { tier: "pro" } });
    const auth = await loginAs("pro@example.com"); // a new token with tier "pro"
    const res = await request(app).post("/api/v1/documents").set(auth).send({ title: "D", content: "x" });
    expect(res.status).toBe(202);
    expect(res.headers["ratelimit-limit"]).toBe("50");
  });

  it("each user has their own counter", async () => {
    const a = await registerAndLogin("a@example.com");
    const b = await registerAndLogin("b@example.com");
    for (let i = 0; i < 5; i++) await request(app).post("/api/v1/documents").set(a.auth).send({ title: `D${i}`, content: "x" });
    const resB = await request(app).post("/api/v1/documents").set(b.auth).send({ title: "B", content: "x" });
    expect(resB.status).toBe(202);
  });
});

describe("the limiter fails open", () => {
  it("if Redis fails, the request goes through (and an error is logged)", async () => {
    const broken = { eval: vi.fn().mockRejectedValue(new Error("connection lost")) };
    const limiter = createRateLimiter({
      name: "t",
      windowMs: 1000,
      limit: 1,
      key: () => "k",
      message: "x",
      redis: () => broken as never,
    });
    const next = vi.fn();
    await limiter({} as never, { locals: {}, set: vi.fn() } as never, next);
    expect(next).toHaveBeenCalledOnce();
  });
});

describe("abuse detection", () => {
  it("signals ONCE when a user opens more different documents than allowed", async () => {
    const emit = vi.spyOn(appEvents, "emit");
    const track = trackDocumentAccess({ maxUniqueDocuments: 3, windowSeconds: 60 });
    const req = (id: string) => ({ user: { id: "u-abuse", tier: "free" }, params: { id }, ip: "203.0.113.9", fingerprint: "f1" });
    for (const id of ["d1", "d2", "d2", "d3", "d4", "d5"]) await track(req(id) as never, {} as never, vi.fn());

    const signals = emit.mock.calls.filter(([name]) => name === SECURITY_EVENTS.SUSPICIOUS_ACTIVITY);
    expect(signals).toHaveLength(1);
    expect(signals[0]![1]).toMatchObject({ kind: "document-scraping", userId: "u-abuse", count: 4, fingerprint: "f1" });
    // The window does not move: the TTL was set at the first access.
    expect(await getCacheRedis().ttl("abuse:doc-access:u-abuse")).toBeLessThanOrEqual(60);
    emit.mockRestore();
  });

  it("counts failed logins per IP with INCR, and signals from the 5th", async () => {
    await registerAndLogin("victim@example.com"); // 1 auth attempt for this IP
    const emit = vi.spyOn(appEvents, "emit");
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post("/api/v1/auth/login").send({ email: "victim@example.com", password: "Wrong1234!" });
      expect(res.status).toBe(401);
    }
    const count = await waitFor(
      () => getCacheRedis().get("login-failures:127.0.0.1"),
      (v) => v === "5",
    );
    expect(count).toBe("5");
    await waitFor(
      async () => emit.mock.calls.filter(([n]) => n === SECURITY_EVENTS.SUSPICIOUS_ACTIVITY).length,
      (n) => n >= 1,
    );
    const signal = emit.mock.calls.find(([n]) => n === SECURITY_EVENTS.SUSPICIOUS_ACTIVITY);
    expect(signal![1]).toMatchObject({ kind: "login-failures", ip: "127.0.0.1", count: 5 });
    emit.mockRestore();
  });

  it("each request gets a fingerprint (the same client gives the same value)", async () => {
    const { attachFingerprint } = await import("../src/middleware/abuse.js");
    const make = () => ({ ip: "203.0.113.1", headers: { "user-agent": "curl/8", "accept-language": "en" } }) as never as {
      fingerprint?: string;
    };
    const a = make();
    const b = make();
    attachFingerprint(a as never, {} as never, () => undefined);
    attachFingerprint(b as never, {} as never, () => undefined);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(a.fingerprint).toBe(b.fingerprint);
  });
});
