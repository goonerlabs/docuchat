import type { Worker } from "bullmq";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { getDeadLetterQueue } from "../src/queues/dead-letter.queue.js";
import { queueDocumentForProcessing } from "../src/queues/document.queue.js";
import { startWorkers, stopWorkers } from "../src/queues/workers.js";
import { usageLogRepository } from "../src/repositories/usage-log.repository.js";
import { registerAndLogin, resetDatabase, waitFor, type Session } from "./helpers.js";
import { emptyQueues } from "./queue-helpers.js";

let workers: Worker[] = [];
beforeAll(async () => {
  await emptyQueues();
  workers = startWorkers();
});
afterAll(async () => {
  await stopWorkers();
  await prisma.$disconnect();
});
beforeEach(resetDatabase);

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

async function upload(session: Session, title: string, content = "hello world") {
  return request(app).post("/api/v1/documents").set(session.auth).send({ title, content });
}

async function waitForStatus(id: string, status: string) {
  return waitFor(
    () => prisma.document.findUniqueOrThrow({ where: { id } }),
    (d) => d.status === status,
  );
}

describe("upload and background processing", () => {
  it("answers 202 at once; the worker makes the chunks; the status goes pending -> ready", async () => {
    const s = await registerAndLogin();
    const res = await upload(s, "Handbook", words(1200));

    expect(res.status).toBe(202);
    expect(res.body.data.document.status).toBe("pending");
    expect(res.body.data.jobId).toBeTruthy();
    expect(res.headers.location).toContain("/processing-status");

    const id = res.body.data.document.id as string;
    const doc = await waitForStatus(id, "ready");
    expect(doc.chunkCount).toBe(3); // 1200 words / 500 = 3 chunks
    const chunks = await prisma.chunk.findMany({ where: { documentId: id }, orderBy: { index: "asc" } });
    expect(chunks.map((c) => c.index)).toEqual([0, 1, 2]);

    const status = await request(app).get(`/api/v1/documents/${id}/processing-status`).set(s.auth);
    expect(status.body.data).toMatchObject({ status: "ready", chunkCount: 3 });

    const logs = await waitFor(
      () => usageLogRepository.findByUser(s.userId),
      (l) => l.some((x) => x.action === "document_processed"),
    );
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["document_created", "document_processed"]));
  });

  it("is idempotent: a second run of the job replaces the chunks, it does not add copies", async () => {
    const s = await registerAndLogin();
    const res = await upload(s, "Twice", words(600));
    const id = res.body.data.document.id as string;
    await waitForStatus(id, "ready");

    // Run the work again (as a retry would), with a new job ID.
    const { processDocumentJob } = await import("../src/queues/document.worker.js");
    await processDocumentJob({
      data: { documentId: id, userId: s.userId, queuedAt: Date.now() },
      attemptsMade: 0,
      opts: { attempts: 3 },
      updateProgress: async () => undefined,
    } as never);
    expect(await prisma.chunk.count({ where: { documentId: id } })).toBe(2);
  });

  it("a job for a document that does not exist fails at once (no retries) and goes to the DLQ", async () => {
    await queueDocumentForProcessing("cmissingdocumentid000000", "cnobody0000000000000000");
    const dlq = getDeadLetterQueue();
    const jobs = await waitFor(
      () => dlq.getJobs(["waiting", "completed", "active", "delayed"]),
      (j) => j.some((x) => x.data.data.documentId === "cmissingdocumentid000000"),
    );
    const failed = jobs.find((x) => x.data.data.documentId === "cmissingdocumentid000000")!;
    expect(failed.data.originalQueue).toBe("document-processing");
    expect(failed.data.attempts).toBe(1); // UnrecoverableError: no retry
    expect(failed.data.error).toContain("does not exist");
  });

  it("only the LAST attempt sets 'failed'", async () => {
    const { isLastAttempt } = await import("../src/queues/document.worker.js");
    expect(isLastAttempt({ attemptsMade: 0, opts: { attempts: 3 } })).toBe(false);
    expect(isLastAttempt({ attemptsMade: 1, opts: { attempts: 3 } })).toBe(false);
    expect(isLastAttempt({ attemptsMade: 2, opts: { attempts: 3 } })).toBe(true);
  });
});

describe("validation", () => {
  it("a bad ID in the URL gives 400, not a database error (500)", async () => {
    const s = await registerAndLogin();
    const res = await request(app).get("/api/v1/documents/not-an-id").set(s.auth);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ field: "id" });
  });

  it("coerces the query strings: ?page=2&limit=1 works; ?limit=500 is refused", async () => {
    const s = await registerAndLogin();
    for (const t of ["A", "B", "C"]) {
      await prisma.document.create({ data: { userId: s.userId, title: t, filename: t, content: "x", status: "ready" } });
    }
    const page2 = await request(app).get("/api/v1/documents?page=2&limit=1&sortBy=title&sortOrder=asc").set(s.auth);
    expect(page2.status).toBe(200);
    expect(page2.body.data.map((d: { title: string }) => d.title)).toEqual(["B"]);
    expect(page2.body.meta).toEqual({ page: 2, limit: 1, total: 3, totalPages: 3 });

    const tooBig = await request(app).get("/api/v1/documents?limit=500").set(s.auth);
    expect(tooBig.status).toBe(400);
  });

  it("refuses an empty title and empty content, with both fields in the details", async () => {
    const s = await registerAndLogin();
    const res = await request(app).post("/api/v1/documents").set(s.auth).send({ title: "", content: "" });
    expect(res.status).toBe(400);
    const fields = res.body.error.details.map((d: { field: string }) => d.field).sort();
    expect(fields).toEqual(["content", "title"]);
  });
});

describe("list: filter, search, sort", () => {
  it("filters by status, searches the title (case-insensitive), sorts", async () => {
    const s = await registerAndLogin();
    const data = [
      { title: "Leave Policy", status: "ready", chunkCount: 5 },
      { title: "leave form", status: "failed", chunkCount: 0 },
      { title: "Travel guide", status: "ready", chunkCount: 9 },
    ];
    for (const d of data) {
      await prisma.document.create({ data: { userId: s.userId, filename: "f", content: "x", ...d } });
    }
    const res = await request(app)
      .get("/api/v1/documents?status=ready&search=LEAVE&sortBy=title&sortOrder=asc")
      .set(s.auth);
    expect(res.body.data.map((d: { title: string }) => d.title)).toEqual(["Leave Policy"]);

    const byChunks = await request(app).get("/api/v1/documents?sortBy=chunkCount&sortOrder=desc").set(s.auth);
    expect(byChunks.body.data.map((d: { chunkCount: number }) => d.chunkCount)).toEqual([9, 5, 0]);
    expect(byChunks.body.data[0]).not.toHaveProperty("content"); // the list never sends the content
  });
});

describe("soft delete", () => {
  it("DELETE keeps the row and the chunks, hides the document, logs the delete; restore brings it back", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const res = await upload(admin, "To delete", words(10));
    const id = res.body.data.document.id as string;
    await waitForStatus(id, "ready");

    const del = await request(app).delete(`/api/v1/documents/${id}`).set(admin.auth);
    expect(del.status).toBe(200);

    const row = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(row.deletedBy).toBe(admin.userId);
    expect(await prisma.chunk.count({ where: { documentId: id } })).toBe(1);

    expect((await request(app).get(`/api/v1/documents/${id}`).set(admin.auth)).status).toBe(404);
    const list = await request(app).get("/api/v1/documents").set(admin.auth);
    expect(list.body.data).toHaveLength(0);
    expect((await request(app).delete(`/api/v1/documents/${id}`).set(admin.auth)).status).toBe(404);

    const logs = await waitFor(
      () => usageLogRepository.findByUser(admin.userId),
      (l) => l.some((x) => x.action === "document_deleted"),
    );
    expect(logs.some((l) => l.action === "document_deleted")).toBe(true);

    const restored = await request(app).post(`/api/v1/documents/${id}/restore`).set(admin.auth);
    expect(restored.status).toBe(200);
    expect((await request(app).get(`/api/v1/documents/${id}`).set(admin.auth)).status).toBe(200);
  });

  it("PATCH changes only the title", async () => {
    const s = await registerAndLogin();
    const doc = await prisma.document.create({
      data: { userId: s.userId, title: "Old", filename: "old", content: "keep me", status: "ready" },
    });
    const res = await request(app).patch(`/api/v1/documents/${doc.id}`).set(s.auth).send({ title: "New" });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe("New");
    const row = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(row.content).toBe("keep me");

    const extra = await request(app).patch(`/api/v1/documents/${doc.id}`).set(s.auth).send({ title: "X", userId: "steal" });
    expect(extra.status).toBe(400); // .strict(): unknown fields are refused, not silently used
  });
});

it("keeps the worker list for the shutdown", () => {
  expect(workers.length).toBeGreaterThan(0);
});
