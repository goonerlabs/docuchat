import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import {
  cacheBump,
  cacheDel,
  cacheDelPattern,
  cacheGet,
  cacheGetOrSet,
  cacheKeys,
  cacheSet,
  getCacheRedis,
  hashKey,
} from "../src/lib/cache.js";
import { config } from "../src/lib/config.js";
import { prisma } from "../src/lib/prisma.js";
import { getRedisConnection } from "../src/queues/connection.js";
import { rbacRepository } from "../src/repositories/rbac.repository.js";
import { registerAndLogin, resetDatabase } from "./helpers.js";

// Integration tests: a REAL Redis (database 1, prefix "docuchat-test:app:") and the real database.
beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe("the cache helpers", () => {
  it("cache-aside: the first read calls the source, the next read comes from Redis", async () => {
    const fetch = vi.fn().mockResolvedValue({ n: 1 });
    expect(await cacheGetOrSet("t:aside", 60, fetch)).toEqual({ n: 1 });
    expect(await cacheGetOrSet("t:aside", 60, fetch)).toEqual({ n: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("puts a TTL on each entry and the prefix on each key", async () => {
    await cacheSet("t:ttl", "x", 60);
    const ttl = await getCacheRedis().ttl("t:ttl");
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
    // The real key name in Redis has the prefix (the queue connection has no keyPrefix).
    expect(await getRedisConnection().exists(`${config.REDIS_KEY_PREFIX}t:ttl`)).toBe(1);
  });

  it("stampede protection: 20 concurrent misses call the source ONCE", async () => {
    const fetch = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 150)); // a slow query
      return ["documents:read"];
    });
    const results = await Promise.all(Array.from({ length: 20 }, () => cacheGetOrSet("t:stampede", 60, fetch)));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r[0] === "documents:read")).toBe(true);
  });

  it("cacheDel: the next read goes to the source", async () => {
    await cacheGetOrSet("t:del", 60, async () => "old");
    await cacheDel("t:del");
    expect(await cacheGetOrSet("t:del", 60, async () => "new")).toBe("new");
  });

  it("the version stops a race: a value read BEFORE an invalidation is never used", async () => {
    // Request A misses and reads the source (the old data) ...
    const slowRead = cacheGetOrSet("t:race", 60, async () => {
      // ... meanwhile the data changes and the key is invalidated ...
      await cacheDel("t:race");
      return "old";
    });
    expect(await slowRead).toBe("old");
    // ... A wrote "old" with the OLD version number, so the next read is a miss.
    expect(await cacheGet("t:race")).toBeNull();
    expect(await cacheGetOrSet("t:race", 60, async () => "new")).toBe("new");
  });

  it("cacheBump makes each key with that version key stale", async () => {
    const opts = { versionKey: "t:list:ver" };
    await cacheSet("t:list:1", "page1", 60, opts);
    await cacheSet("t:list:2", "page2", 60, opts);
    expect(await cacheGet("t:list:1", opts)).toBe("page1");
    await cacheBump("t:list:ver");
    expect(await cacheGet("t:list:1", opts)).toBeNull();
    expect(await cacheGet("t:list:2", opts)).toBeNull();
  });

  it("does not cache null (a 'not found' is asked again next time)", async () => {
    const fetch = vi.fn().mockResolvedValue(null);
    await cacheGetOrSet("t:null", 60, fetch);
    await cacheGetOrSet("t:null", 60, fetch);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("cacheDelPattern (SCAN) deletes only the matching keys, with the prefix handled", async () => {
    await cacheSet("t:pat:a", 1, 60);
    await cacheSet("t:pat:b", 2, 60);
    await cacheSet("t:other", 3, 60);
    expect(await cacheDelPattern("t:pat:*")).toBe(2);
    expect(await cacheGet("t:pat:a")).toBeNull();
    expect(await cacheGet("t:other")).toBe(3);
  });

  it("hashKey is deterministic and short", () => {
    expect(hashKey("what is the leave policy?", "doc1")).toBe(hashKey("what is the leave policy?", "doc1"));
    expect(hashKey("a", "bc")).not.toBe(hashKey("ab", "c"));
    expect(hashKey("x".repeat(10_000))).toHaveLength(32);
  });
});

describe("permissions cache", () => {
  it("the second request reads the permissions from Redis, not from the database", async () => {
    const s = await registerAndLogin();
    const spy = vi.spyOn(rbacRepository, "findPermissionNames");
    await request(app).get("/api/v1/documents").set(s.auth);
    await request(app).get("/api/v1/documents").set(s.auth);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await cacheGet<string[]>(cacheKeys.permissions(s.userId))).toContain("documents:read");
    spy.mockRestore();
  });

  it("an admin revoke clears the cache AT ONCE: the same token gets 403 on the next request", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const s = await registerAndLogin("user@example.com");
    expect((await request(app).post("/api/v1/conversations").set(s.auth).send({})).status).toBe(201); // cached now

    await request(app).post(`/api/v1/admin/users/${s.userId}/roles`).set(admin.auth).send({ roleName: "viewer" });
    const revoke = await request(app).delete(`/api/v1/admin/users/${s.userId}/roles/member`).set(admin.auth);
    expect(revoke.status).toBe(200);

    expect((await request(app).post("/api/v1/conversations").set(s.auth).send({})).status).toBe(403);
  });
});

describe("document cache", () => {
  it("a title change and a delete are visible at once (the repository invalidates)", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const doc = await prisma.document.create({
      data: { userId: admin.userId, title: "Old", filename: "old", content: "x", status: "ready" },
    });
    expect((await request(app).get(`/api/v1/documents/${doc.id}`).set(admin.auth)).body.data.title).toBe("Old");
    expect(await cacheGet(cacheKeys.document(doc.id))).not.toBeNull();

    await request(app).patch(`/api/v1/documents/${doc.id}`).set(admin.auth).send({ title: "New" });
    const after = await request(app).get(`/api/v1/documents/${doc.id}`).set(admin.auth);
    expect(after.body.data.title).toBe("New");
    // The Date fields are still correct after a cache hit.
    expect(Number.isNaN(Date.parse(after.body.data.createdAt))).toBe(false);

    await request(app).delete(`/api/v1/documents/${doc.id}`).set(admin.auth);
    expect((await request(app).get(`/api/v1/documents/${doc.id}`).set(admin.auth)).status).toBe(404);
  });
});

describe("conversation list cache", () => {
  it("a new message shows in the list on the very next request (event invalidation)", async () => {
    const s = await registerAndLogin();
    const conv = await request(app).post("/api/v1/conversations").set(s.auth).send({ title: "Q" });
    const first = await request(app).get("/api/v1/conversations").set(s.auth);
    const before = first.body.data.find((c: { id: string }) => c.id === conv.body.data.id);
    expect(before.messageCount).toBe(0);

    await request(app).post(`/api/v1/conversations/${conv.body.data.id}/messages`).set(s.auth).send({ content: "Hi" });
    const second = await request(app).get("/api/v1/conversations").set(s.auth);
    const after = second.body.data.find((c: { id: string }) => c.id === conv.body.data.id);
    expect(after.messageCount).toBe(2); // the question and the answer
    expect(after.lastMessage).not.toBeNull();
  });
});

describe("HTTP caching", () => {
  it("a second GET with If-None-Match gets 304 and no body; a change gives a new ETag", async () => {
    const s = await registerAndLogin();
    const doc = await prisma.document.create({
      data: { userId: s.userId, title: "Handbook", filename: "handbook", content: "x", status: "ready" },
    });
    const first = await request(app).get(`/api/v1/documents/${doc.id}`).set(s.auth);
    expect(first.status).toBe(200);
    expect(first.headers.etag).toBeTruthy();
    expect(first.headers["cache-control"]).toBe("private, no-cache");
    expect(first.headers.vary).toMatch(/Authorization/);

    const second = await request(app).get(`/api/v1/documents/${doc.id}`).set(s.auth).set("If-None-Match", first.headers.etag!);
    expect(second.status).toBe(304);
    expect(second.text ?? "").toBe("");

    await request(app).patch(`/api/v1/documents/${doc.id}`).set(s.auth).send({ title: "Handbook v2" });
    const third = await request(app).get(`/api/v1/documents/${doc.id}`).set(s.auth).set("If-None-Match", first.headers.etag!);
    expect(third.status).toBe(200);
    expect(third.headers.etag).not.toBe(first.headers.etag);
  });

  it("the auth answers (tokens) have Cache-Control: no-store", async () => {
    await registerAndLogin();
    const res = await request(app).post("/api/v1/auth/login").send({ email: "test@example.com", password: "Test1234!" });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
