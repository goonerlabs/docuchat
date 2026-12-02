import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { signWebhookBody } from "../src/middleware/verify-webhook.js";
import { startWorkers, stopWorkers } from "../src/queues/workers.js";
import { registerAndLogin, resetDatabase, waitFor } from "./helpers.js";
import { emptyQueues } from "./queue-helpers.js";

const SECRET = process.env.WEBHOOK_SECRET!;

beforeAll(async () => {
  await emptyQueues();
  startWorkers();
});
afterAll(async () => {
  await stopWorkers();
  await prisma.$disconnect();
});
beforeEach(resetDatabase);

function send(body: string, signature?: string) {
  const req = request(app).post("/webhooks/example").set("Content-Type", "application/json");
  if (signature !== undefined) req.set("X-Webhook-Signature", signature);
  return req.send(body);
}

describe("signature check", () => {
  it("refuses a request with no signature (401)", async () => {
    const res = await send(JSON.stringify({ id: "evt_1", type: "ping" }));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("MISSING_SIGNATURE");
  });

  it("refuses a wrong signature (401) and a body changed after signing (401)", async () => {
    const body = JSON.stringify({ id: "evt_1", type: "ping" });
    expect((await send(body, signWebhookBody(body, "another-secret-another-secret-0000"))).status).toBe(401);

    const signed = signWebhookBody(body, SECRET);
    const changed = JSON.stringify({ id: "evt_1", type: "ping", extra: 1 });
    expect((await send(changed, signed)).status).toBe(401);
  });

  it("checks the RAW bytes: the same JSON with other spaces has another signature", async () => {
    const compact = '{"id":"evt_2","type":"ping"}';
    const spaced = '{ "id": "evt_2", "type": "ping" }';
    expect((await send(spaced, signWebhookBody(compact, SECRET))).status).toBe(401);
    expect((await send(spaced, signWebhookBody(spaced, SECRET))).status).toBe(202);
  });
});

describe("idempotency", () => {
  it("the same event sent twice is processed once", async () => {
    const s = await registerAndLogin();
    const body = JSON.stringify({
      id: "evt_import_1",
      type: "document.imported",
      data: { userId: s.userId, title: "Imported doc", content: "text from the other system" },
    });
    const sig = signWebhookBody(body, SECRET);

    const first = await send(body, sig);
    expect(first.status).toBe(202);
    expect(first.body.data).toEqual({ received: true, duplicate: false });

    const event = await waitFor(
      () => prisma.webhookEvent.findUnique({ where: { id: "evt_import_1" } }),
      (e) => !!e?.processedAt,
    );
    expect(event?.processedAt).toBeInstanceOf(Date);

    const second = await send(body, sig);
    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);

    // ONE document, not two.
    expect(await prisma.document.count({ where: { userId: s.userId, title: "Imported doc" } })).toBe(1);
  });

  it("two deliveries at the same moment still make one document", async () => {
    const s = await registerAndLogin();
    const body = JSON.stringify({
      id: "evt_race",
      type: "document.imported",
      data: { userId: s.userId, title: "Race", content: "x" },
    });
    const sig = signWebhookBody(body, SECRET);
    const [a, b] = await Promise.all([send(body, sig), send(body, sig)]);
    expect([a.status, b.status].every((x) => x === 202 || x === 200)).toBe(true);

    await waitFor(
      () => prisma.webhookEvent.findUnique({ where: { id: "evt_race" } }),
      (e) => !!e?.processedAt,
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(await prisma.document.count({ where: { title: "Race" } })).toBe(1);
  });

  it("refuses a signed body with the wrong shape (400)", async () => {
    const body = JSON.stringify({ type: "no id" });
    const res = await send(body, signWebhookBody(body, SECRET));
    expect(res.status).toBe(400);
  });
});
