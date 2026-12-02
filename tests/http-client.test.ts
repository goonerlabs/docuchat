import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBreaker } from "../src/lib/http/breaker.js";
import { createServiceClient } from "../src/lib/http/client.js";
import { isRetryable, withRetry } from "../src/lib/http/retry.js";

// A small fake "external API". Each test sets the answers it wants.
let answers: { status: number; headers?: Record<string, string> }[] = [];
let calls = 0;
const server = http.createServer((_req, res) => {
  calls++;
  const next = answers.shift() ?? { status: 200 };
  res.writeHead(next.status, { "Content-Type": "application/json", ...next.headers });
  res.end(JSON.stringify({ ok: next.status < 400 }));
});
let baseURL = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  answers = [];
  calls = 0;
});

const client = () => createServiceClient({ name: "fake", baseURL, timeoutMs: 1000 });

describe("withRetry", () => {
  it("does NOT retry a 400 (a permanent failure)", async () => {
    answers = [{ status: 400 }, { status: 200 }];
    await expect(withRetry(() => client().get("/x"), { baseDelayMs: 1 })).rejects.toMatchObject({ response: { status: 400 } });
    expect(calls).toBe(1);
  });

  it("retries a 503 and then succeeds", async () => {
    answers = [{ status: 503 }, { status: 503 }, { status: 200 }];
    const res = await withRetry(() => client().get("/x"), { baseDelayMs: 1 });
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
  });

  it("stops after maxAttempts", async () => {
    answers = [{ status: 500 }, { status: 500 }, { status: 500 }, { status: 200 }];
    await expect(withRetry(() => client().get("/x"), { baseDelayMs: 1, maxAttempts: 3 })).rejects.toBeTruthy();
    expect(calls).toBe(3);
  });

  it("honors Retry-After on a 429", async () => {
    answers = [{ status: 429, headers: { "Retry-After": "1" } }, { status: 200 }];
    const started = Date.now();
    await withRetry(() => client().get("/x"), { baseDelayMs: 1 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
  });

  it("retries a network error (nobody listens on the port)", async () => {
    const dead = createServiceClient({ name: "dead", baseURL: "http://127.0.0.1:9", timeoutMs: 500 });
    let attempts = 0;
    await expect(
      withRetry(
        () => {
          attempts++;
          return dead.get("/x");
        },
        { baseDelayMs: 1 },
      ),
    ).rejects.toBeTruthy();
    expect(attempts).toBe(3);
  });

  it("isRetryable: our own bug (not an HTTP error) is never retried", () => {
    expect(isRetryable(new TypeError("x is undefined"))).toBe(false);
  });
});

describe("circuit breaker", () => {
  it("opens after the failures and then fails at once with a 503 AppError, with no call", async () => {
    const api = client();
    const { fire, breaker } = createBreaker("Fake", (path: string) => api.get(path), { timeoutMs: 2000, resetTimeoutMs: 60_000 });
    answers = Array.from({ length: 10 }, () => ({ status: 500 }));

    for (let i = 0; i < 6; i++) await fire("/x").catch(() => undefined);
    expect(breaker.opened).toBe(true);

    const before = calls;
    await expect(fire("/x")).rejects.toMatchObject({ statusCode: 503, code: "UPSTREAM_UNAVAILABLE" });
    expect(calls).toBe(before); // no network call while OPEN
    breaker.shutdown();
  });

  it("does not open on 4xx answers (our mistakes are not an outage)", async () => {
    const api = client();
    const { fire, breaker } = createBreaker("Fake4xx", (path: string) => api.get(path), { timeoutMs: 2000 });
    answers = Array.from({ length: 10 }, () => ({ status: 404 }));
    for (let i = 0; i < 8; i++) await fire("/x").catch(() => undefined);
    expect(breaker.opened).toBe(false);
    breaker.shutdown();
  });
});
