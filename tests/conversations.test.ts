import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { registerAndLogin, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe("conversations", () => {
  it("send a message: the user message, the answer, the updatedAt and the usage log are written together", async () => {
    const s = await registerAndLogin();
    const conv = await request(app).post("/api/v1/conversations").set(s.auth).send({ title: "Q&A" });
    expect(conv.status).toBe(201);
    const id = conv.body.data.id as string;

    const before = await prisma.conversation.findUniqueOrThrow({ where: { id } });
    const res = await request(app).post(`/api/v1/conversations/${id}/messages`).set(s.auth).send({ content: "Hi?" });
    expect(res.status).toBe(201);
    expect(res.body.data.userMessage.role).toBe("user");
    expect(res.body.data.assistantMessage.role).toBe("assistant");

    const after = await prisma.conversation.findUniqueOrThrow({ where: { id } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect(await prisma.usageLog.count({ where: { userId: s.userId, action: "chat" } })).toBe(1);
  });

  it("lists conversations with the last message and the count, newest first", async () => {
    const s = await registerAndLogin();
    const a = await request(app).post("/api/v1/conversations").set(s.auth).send({ title: "A" });
    await request(app).post(`/api/v1/conversations/${a.body.data.id}/messages`).set(s.auth).send({ content: "one" });

    const res = await request(app).get("/api/v1/conversations").set(s.auth);
    expect(res.status).toBe(200);
    const first = res.body.data[0];
    expect(first.title).toBe("A"); // most recently updated first
    expect(first.messageCount).toBe(2);
    expect(first.lastMessage.role).toBe("assistant");
    // The welcome conversation from registration is the second one.
    expect(res.body.meta.total).toBe(2);
  });

  it("a document that does not exist gives 422 (a business rule), not 400", async () => {
    const s = await registerAndLogin();
    const res = await request(app)
      .post("/api/v1/conversations")
      .set(s.auth)
      .send({ documentId: "cmissingdocumentid000000" });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].field).toBe("documentId");
  });

  it("a bad ID AND an empty message give two errors in one answer", async () => {
    const s = await registerAndLogin();
    const res = await request(app).post("/api/v1/conversations/bad/messages").set(s.auth).send({ content: "" });
    expect(res.status).toBe(400);
    const fields = res.body.error.details.map((d: { field: string }) => d.field).sort();
    expect(fields).toEqual(["content", "id"]);
  });

  it("the conversation of another user is 404, and nothing is written", async () => {
    const owner = await registerAndLogin("owner@example.com");
    const other = await registerAndLogin("other@example.com");
    const conv = await request(app).post("/api/v1/conversations").set(owner.auth).send({ title: "Private" });
    const res = await request(app)
      .post(`/api/v1/conversations/${conv.body.data.id}/messages`)
      .set(other.auth)
      .send({ content: "let me in" });
    expect(res.status).toBe(404);
    expect(await prisma.message.count()).toBe(0);
  });

  it("rolls back ALL the writes when one write in the transaction fails", async () => {
    const s = await registerAndLogin();
    const conv = await request(app).post("/api/v1/conversations").set(s.auth).send({ title: "T" });
    const id = conv.body.data.id as string;

    // Make the LAST write in the transaction (the usage log) fail: a database trigger refuses "chat" logs.
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION refuse_chat_log() RETURNS trigger AS $$
      BEGIN IF NEW.action = 'chat' THEN RAISE EXCEPTION 'usage log refused (test)'; END IF; RETURN NEW; END;
      $$ LANGUAGE plpgsql;`);
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER refuse_chat_log BEFORE INSERT ON "UsageLog" FOR EACH ROW EXECUTE FUNCTION refuse_chat_log();`,
    );
    try {
      const res = await request(app).post(`/api/v1/conversations/${id}/messages`).set(s.auth).send({ content: "Hi" });
      expect(res.status).toBe(500);
      expect(res.body.error.message).toBe("An unexpected error occurred"); // no SQL text to the client
      // The two messages were created BEFORE the failure, and the rollback removed them.
      expect(await prisma.message.count({ where: { conversationId: id } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS refuse_chat_log ON "UsageLog";`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS refuse_chat_log();`);
    }
  });
});
