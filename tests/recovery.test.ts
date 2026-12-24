import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import * as cache from "../src/lib/cache.js";
import { prisma } from "../src/lib/prisma.js";
import { signWebhookBody } from "../src/middleware/verify-webhook.js";
import { getDocumentQueue } from "../src/queues/document.queue.js";
import { getWebhookQueue } from "../src/queues/webhook.queue.js";
import { startWorkers, stopWorkers } from "../src/queues/workers.js";
import { rbacRepository } from "../src/repositories/rbac.repository.js";
import { userRepository } from "../src/repositories/user.repository.js";
import { webhookEventRepository } from "../src/repositories/webhook-event.repository.js";
import { PASSWORD, registerAndLogin, resetDatabase, waitFor } from "./helpers.js";
import { emptyQueues } from "./queue-helpers.js";

// What happens AFTER a failure: a crash between two steps, a job that failed, two requests at one moment.
beforeAll(async () => {
  await emptyQueues();
  startWorkers();
});
afterAll(async () => {
  await stopWorkers();
  await prisma.$disconnect();
});
beforeEach(resetDatabase);

function sendEvent(id: string, data: object) {
  const body = JSON.stringify({ id, type: "document.imported", data });
  const signature = signWebhookBody(body, process.env.WEBHOOK_SECRET!);
  return request(app).post("/webhooks/example").set("Content-Type", "application/json").set("X-Webhook-Signature", signature).send(body);
}
const findEvent = (id: string) => prisma.webhookEvent.findUnique({ where: { id } });
const waitForProcessed = (id: string) => waitFor(() => findEvent(id), (e) => !!e?.processedAt);

describe("webhook events", () => {
  it("an event that failed on every attempt runs again when the provider sends it again", async () => {
    const s = await registerAndLogin();
    const create = vi.spyOn(prisma.document, "create").mockRejectedValue(new Error("the database is down"));
    const data = { userId: s.userId, title: "Second try", content: "text" };
    try {
      expect((await sendEvent("evt_fails", data)).status).toBe(202);
      const failed = await waitFor(() => getWebhookQueue().getFailedCount(), (n) => n === 1);
      expect(failed).toBe(1); // no attempt is left
    } finally {
      create.mockRestore();
    }
    expect((await findEvent("evt_fails"))?.processedAt).toBeNull();

    await sendEvent("evt_fails", data);
    expect((await waitForProcessed("evt_fails"))?.processedAt).toBeInstanceOf(Date);
    expect(await prisma.document.count({ where: { title: "Second try" } })).toBe(1);
  });

  it("accepts an event ID with ':'", async () => {
    const s = await registerAndLogin();
    const res = await sendEvent("evt:1", { userId: s.userId, title: "Colon", content: "text" });
    expect(res.status).toBe(202);
    expect((await waitForProcessed("evt:1"))?.processedAt).toBeInstanceOf(Date);
  });

  it("a crash after the import and before 'processed' makes no second document", async () => {
    const s = await registerAndLogin();
    const mark = vi.spyOn(webhookEventRepository, "markProcessed").mockRejectedValueOnce(new Error("crash"));
    try {
      await sendEvent("evt_crash", { userId: s.userId, title: "Once", content: "text" });
      expect((await waitForProcessed("evt_crash"))?.processedAt).toBeInstanceOf(Date);
    } finally {
      mark.mockRestore();
    }
    expect(await prisma.document.count({ where: { title: "Once" } })).toBe(1);
  });
});

describe("documents", () => {
  it("a document deleted before the worker came to it is processed after the restore", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const doc = await prisma.document.create({
      data: { userId: admin.userId, title: "Early delete", filename: "early", content: "some text", status: "pending", deletedAt: new Date() },
    });
    // The job that found a deleted document and did nothing.
    const job = await getDocumentQueue().add("process-document", { documentId: doc.id, userId: admin.userId, queuedAt: Date.now() }, { jobId: `document-${doc.id}` });
    await waitFor(() => job.getState(), (state) => state === "completed" || state === "failed");

    expect((await request(app).post(`/api/v1/documents/${doc.id}/restore`).set(admin.auth)).status).toBe(200);
    const after = await waitFor(() => prisma.document.findUniqueOrThrow({ where: { id: doc.id } }), (d) => d.status === "ready");
    expect(after.status).toBe("ready");
  });
});

describe("users and roles", () => {
  it("two registrations with one email at the same moment: one 201, one 409", async () => {
    // Both requests pass the first check, as in a real race.
    const find = vi.spyOn(userRepository, "findByEmail").mockResolvedValue(null);
    try {
      const register = () => request(app).post("/api/v1/auth/register").send({ name: "A", email: "race@example.com", password: PASSWORD });
      const results = await Promise.all([register(), register()]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error.code).toBe("EMAIL_TAKEN");
    } finally {
      find.mockRestore();
    }
  });

  it("two admins who revoke each other at the same moment: one admin stays", async () => {
    const a = await registerAndLogin("a@example.com", "admin");
    const b = await registerAndLogin("b@example.com", "admin");
    const role = await rbacRepository.findRoleByName("admin");
    for (let round = 0; round < 5; round++) {
      await Promise.all([a, b].map((u) => prisma.userRole.upsert({ where: { userId_roleId: { userId: u.userId, roleId: role!.id } }, create: { userId: u.userId, roleId: role!.id }, update: {} })));
      const results = await Promise.all([a, b].map((u) => rbacRepository.revokeRole(u.userId, role!.id, { keepLast: true })));
      expect(results.sort()).toEqual(["last", "removed"]);
    }
  });

  it("a revoke that cannot clear the cache is a 503; a second try clears it", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const target = await registerAndLogin("target@example.com");
    const revoke = () => request(app).delete(`/api/v1/admin/users/${target.userId}/roles/member`).set(admin.auth);
    expect((await request(app).get("/api/v1/documents").set(target.auth)).status).toBe(200); // cached now

    const multi = vi.spyOn(cache.getCacheRedis(), "multi").mockImplementation(() => {
      throw new Error("Redis is down");
    });
    try {
      const res = await revoke();
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("PERMISSION_CACHE_UNAVAILABLE");
    } finally {
      multi.mockRestore();
    }
    expect((await revoke()).status).toBe(404); // the role is gone, and the cache is clean now
    expect((await request(app).get("/api/v1/documents").set(target.auth)).status).toBe(403);
  });
});
