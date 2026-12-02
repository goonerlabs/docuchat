import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { usageLogRepository } from "../src/repositories/usage-log.repository.js";
import { registerAndLogin, resetDatabase, waitFor } from "./helpers.js";

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function makeDocument(ownerId: string, title = "Handbook") {
  return prisma.document.create({
    data: { userId: ownerId, title, filename: "handbook", content: "some text", status: "ready" },
  });
}

describe("the seeded roles", () => {
  it("has 3 roles; admin has all 9 permissions, member 5, viewer 2", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const res = await request(app).get("/api/v1/admin/roles").set(admin.auth);
    expect(res.status).toBe(200);
    const byName = Object.fromEntries((res.body.data as { name: string; permissions: string[] }[]).map((r) => [r.name, r]));
    expect(byName.admin!.permissions).toHaveLength(9);
    expect(byName.member!.permissions).toEqual([
      "conversations:create",
      "conversations:read",
      "documents:create",
      "documents:read",
      "documents:update",
    ]);
    expect(byName.viewer!.permissions).toEqual(["conversations:read", "documents:read"]);
  });
});

describe("permissions on the document routes", () => {
  it("member: can create and read, can NOT delete (403)", async () => {
    const member = await registerAndLogin("member@example.com");
    const doc = await makeDocument(member.userId);

    expect((await request(app).get("/api/v1/documents").set(member.auth)).status).toBe(200);
    expect((await request(app).get(`/api/v1/documents/${doc.id}`).set(member.auth)).status).toBe(200);
    const del = await request(app).delete(`/api/v1/documents/${doc.id}`).set(member.auth);
    expect(del.status).toBe(403);
    expect(del.body.error.code).toBe("FORBIDDEN");
  });

  it("viewer: can read, can NOT create (403)", async () => {
    const viewer = await registerAndLogin("viewer@example.com", "viewer");
    expect((await request(app).get("/api/v1/documents").set(viewer.auth)).status).toBe(200);
    const create = await request(app).post("/api/v1/documents").set(viewer.auth).send({ title: "x", content: "y" });
    expect(create.status).toBe(403);
  });

  it("checks the permission BEFORE the validation: a viewer with bad input gets 403, not 400", async () => {
    const viewer = await registerAndLogin("viewer@example.com", "viewer");
    const res = await request(app).post("/api/v1/documents").set(viewer.auth).send({});
    expect(res.status).toBe(403);
  });

  it("answers 404 (not 403) for the document of another user", async () => {
    const owner = await registerAndLogin("owner@example.com");
    const other = await registerAndLogin("other@example.com");
    const doc = await makeDocument(owner.userId);

    const res = await request(app).get(`/api/v1/documents/${doc.id}`).set(other.auth);
    expect(res.status).toBe(404);
    // The same answer as for an ID that does not exist: no information leaks.
    const missing = await request(app).get("/api/v1/documents/cmissingmissingmissing00").set(other.auth);
    expect(missing.status).toBe(404);
    expect(res.body).toEqual(missing.body);
  });

  it("admin: sees the documents of other users", async () => {
    const owner = await registerAndLogin("owner@example.com");
    const admin = await registerAndLogin("admin@example.com", "admin");
    const doc = await makeDocument(owner.userId);
    expect((await request(app).get(`/api/v1/documents/${doc.id}`).set(admin.auth)).status).toBe(200);
  });
});

describe("the admin role endpoints", () => {
  it("a non-admin gets 403 on each admin endpoint", async () => {
    const member = await registerAndLogin("member@example.com");
    expect((await request(app).get("/api/v1/admin/roles").set(member.auth)).status).toBe(403);
    const assign = await request(app)
      .post(`/api/v1/admin/users/${member.userId}/roles`)
      .set(member.auth)
      .send({ roleName: "admin" });
    expect(assign.status).toBe(403); // a member cannot make himself admin
  });

  it("assigns and revokes a role, and writes an audit log for each", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const target = await registerAndLogin("target@example.com");

    const assign = await request(app)
      .post(`/api/v1/admin/users/${target.userId}/roles`)
      .set(admin.auth)
      .send({ roleName: "viewer" });
    expect(assign.status).toBe(200);
    expect(assign.body.data.roles).toEqual(["member", "viewer"]);

    const revoke = await request(app).delete(`/api/v1/admin/users/${target.userId}/roles/member`).set(admin.auth);
    expect(revoke.status).toBe(200);
    expect(revoke.body.data.roles).toEqual(["viewer"]);

    // The revoked permission stops AT ONCE, with the same token (no roles in the JWT).
    const create = await request(app).post("/api/v1/documents").set(target.auth).send({ title: "x", content: "y" });
    expect(create.status).toBe(403);

    const logs = await waitFor(
      () => usageLogRepository.findByUser(admin.userId),
      (l) => l.filter((x) => x.action.startsWith("role_")).length >= 2,
    );
    const audit = logs.filter((l) => l.action.startsWith("role_"));
    expect(audit.map((l) => l.action).sort()).toEqual(["role_assigned", "role_revoked"]);
    expect(audit[0]!.metadata).toMatchObject({ targetUserId: target.userId });
  });

  it("refuses an unknown role (422) and an unknown user (404)", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const role = await request(app)
      .post(`/api/v1/admin/users/${admin.userId}/roles`)
      .set(admin.auth)
      .send({ roleName: "superuser" });
    expect(role.status).toBe(422);
    const user = await request(app)
      .post("/api/v1/admin/users/cnobodynobodynobody00000/roles")
      .set(admin.auth)
      .send({ roleName: "viewer" });
    expect(user.status).toBe(404);
  });

  it("does not let the last admin lose the admin role", async () => {
    const admin = await registerAndLogin("admin@example.com", "admin");
    const res = await request(app).delete(`/api/v1/admin/users/${admin.userId}/roles/admin`).set(admin.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("LAST_ADMIN");
  });

  it("deleting a role removes it from the users (cascade on the join table)", async () => {
    const target = await registerAndLogin("target@example.com");
    const temp = await prisma.role.create({ data: { name: "temp" } });
    await prisma.userRole.create({ data: { userId: target.userId, roleId: temp.id } });
    await prisma.role.delete({ where: { id: temp.id } });
    expect(await prisma.userRole.count({ where: { roleId: temp.id } })).toBe(0);
  });
});
