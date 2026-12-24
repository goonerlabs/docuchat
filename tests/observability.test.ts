import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { routeLabel } from "../src/lib/metrics.js";
import { prisma } from "../src/lib/prisma.js";
import { correlationIdFrom, getCorrelationId, runWithContext } from "../src/lib/request-context.js";
import { getDocumentQueue } from "../src/queues/document.queue.js";
import { readiness } from "../src/services/health.service.js";
import { registerAndLogin, resetDatabase } from "./helpers.js";
import { emptyQueues } from "./queue-helpers.js";

beforeEach(resetDatabase);
afterAll(async () => {
  await emptyQueues();
  await prisma.$disconnect();
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("correlation IDs", () => {
  it("each answer has a new X-Correlation-Id", async () => {
    const a = await request(app).get("/health");
    const b = await request(app).get("/health");
    expect(a.headers["x-correlation-id"]).toMatch(UUID);
    expect(a.headers["x-correlation-id"]).not.toBe(b.headers["x-correlation-id"]);
  });

  it("a safe ID from the client is kept; an unsafe one is replaced", async () => {
    const kept = await request(app).get("/health").set("X-Correlation-Id", "trace-abc.123");
    expect(kept.headers["x-correlation-id"]).toBe("trace-abc.123");
    const replaced = await request(app).get("/health").set("X-Correlation-Id", "x".repeat(200));
    expect(replaced.headers["x-correlation-id"]).toMatch(UUID);
    expect(correlationIdFrom("bad id with spaces")).toMatch(UUID);
  });

  it("the ID goes into the queue job, so the worker logs with the same ID", async () => {
    await emptyQueues();
    const s = await registerAndLogin();
    const res = await request(app)
      .post("/api/v1/documents")
      .set(s.auth)
      .set("X-Correlation-Id", "upload-trace-1")
      .send({ title: "Handbook", content: "text" });
    expect(res.status).toBe(202);
    const job = await getDocumentQueue().getJob(res.body.data.jobId);
    expect(job?.data.correlationId).toBe("upload-trace-1");
  });

  it("runWithContext gives the ID to all code inside it, also after an await", async () => {
    const seen = await runWithContext({ correlationId: "job-7" }, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return getCorrelationId();
    });
    expect(seen).toBe("job-7");
    expect(getCorrelationId()).toBeUndefined();
  });
});

describe("health checks", () => {
  it("liveness: 200 with the uptime, no dependency check", async () => {
    const res = await request(app).get("/health/live");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(typeof res.body.uptimeSeconds).toBe("number");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("readiness: 200 when the database and Redis answer", async () => {
    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body.checks.database.status).toBe("ok");
    expect(res.body.checks.redis.status).toBe("ok");
  });

  it("readiness: 'degraded' when one check fails, with no error text in the answer", async () => {
    const result = await readiness({
      database: async () => undefined,
      redis: async () => {
        throw new Error("connect ECONNREFUSED redis://:secret@10.0.0.5:6379");
      },
    });
    expect(result.ready).toBe(false);
    expect(result.body.status).toBe("degraded");
    expect(result.body.checks.redis!.status).toBe("error");
    expect(JSON.stringify(result.body)).not.toContain("ECONNREFUSED");
  });

  it("readiness: a check that hangs fails after the timeout (2 s)", async () => {
    const started = Date.now();
    const result = await readiness({ database: () => new Promise(() => undefined) });
    expect(result.ready).toBe(false);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});

describe("metrics", () => {
  it("GET /metrics: Prometheus text with HTTP, default and queue metrics", async () => {
    const s = await registerAndLogin();
    const doc = await prisma.document.create({
      data: { userId: s.userId, title: "T", filename: "t", content: "x", status: "ready" },
    });
    await request(app).get(`/api/v1/documents/${doc.id}`).set(s.auth);
    await request(app).get("/no/such/route/12345");

    const res = await request(app).get("/metrics");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/plain/);
    expect(res.text).toMatch(/docuchat_http_requests_total\{method="GET",route="\/api\/v1\/documents\/:id",status_code="200"\} \d+/);
    expect(res.text).toContain('route="unmatched"');
    expect(res.text).toContain("docuchat_http_request_duration_seconds_bucket");
    expect(res.text).toContain("docuchat_process_cpu_user_seconds_total");
    expect(res.text).toContain('docuchat_queue_jobs{queue="document-processing"');
    expect(res.text).toContain("docuchat_cache_operations_total");
    // No document ID in a label: no cardinality explosion.
    expect(res.text).not.toContain(doc.id);
  });

  it("routeLabel: the pattern of the route, so a client cannot make new labels", () => {
    expect(routeLabel("/:id/processing-status", "/api/v1/documents/cm3kq2x8f0000abcd1234efgh/processing-status")).toBe(
      "/api/v1/documents/:id/processing-status",
    );
    expect(routeLabel("/:id", "/api/v1/documents/junk-1")).toBe("/api/v1/documents/:id");
    expect(routeLabel("/", "/API/v1/documents/")).toBe("/api/v1/documents");
    expect(routeLabel(undefined, "/random/scan/path")).toBe("unmatched");
  });

  it("random IDs in the URL give ONE label", async () => {
    const s = await registerAndLogin("labels@example.com");
    await request(app).get("/api/v1/documents/junk-label-1").set(s.auth);
    await request(app).get("/api/v1/documents/junk-label-2").set(s.auth);
    expect((await request(app).get("/metrics")).text).not.toContain("junk-label");
  });
});
