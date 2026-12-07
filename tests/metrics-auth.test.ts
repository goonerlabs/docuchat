import { describe, expect, it } from "vitest";

// With METRICS_TOKEN set, /metrics needs "Authorization: Bearer <token>".
// The token is set BEFORE the app loads its config (each test file has its own modules).
process.env.METRICS_TOKEN = "metrics-token-for-tests-0001";
const { default: request } = await import("supertest");
const { app } = await import("../src/app.js");

describe("GET /metrics with a token", () => {
  it("404 with no token or a wrong token; 200 with the right one", async () => {
    expect((await request(app).get("/metrics")).status).toBe(404);
    expect((await request(app).get("/metrics").set("Authorization", "Bearer wrong")).status).toBe(404);
    const ok = await request(app).get("/metrics").set("Authorization", "Bearer metrics-token-for-tests-0001");
    expect(ok.status).toBe(200);
    expect(ok.text).toContain("docuchat_http_requests_total");
  });
});
