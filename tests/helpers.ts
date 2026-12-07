import request from "supertest";
import { app } from "../src/app.js";
import { cacheDelPattern } from "../src/lib/cache.js";
import { prisma } from "../src/lib/prisma.js";
import { rbacRepository } from "../src/repositories/rbac.repository.js";

// Empty each table. Deleting the users also deletes their rows in the other tables (cascade).
// The roles and permissions stay: the global setup seeded them.
// The cache and the rate-limit counters (prefix "docuchat-test:app:") are emptied too.
export async function resetDatabase() {
  await prisma.webhookEvent.deleteMany();
  await prisma.user.deleteMany();
  await cacheDelPattern("*");
}

// A listener runs after the response. Wait until its result is in the database.
export async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 5000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > end) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export const PASSWORD = "Test1234!";

export type Session = { userId: string; accessToken: string; refreshToken: string; auth: { Authorization: string } };

// Register + log in. role: the role to give in addition to the default "member".
export async function registerAndLogin(email = "test@example.com", role?: "admin" | "viewer"): Promise<Session> {
  const reg = await request(app).post("/api/v1/auth/register").send({ name: "Test User", email, password: PASSWORD });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  const userId = reg.body.data.id as string;

  if (role) {
    const r = await rbacRepository.findRoleByName(role);
    await rbacRepository.assignRole({ userId, roleId: r!.id });
    if (role === "viewer") {
      // A viewer has ONLY the viewer role.
      const member = await rbacRepository.findRoleByName("member");
      await rbacRepository.revokeRole(userId, member!.id);
    }
  }

  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("User-Agent", "vitest")
    .send({ email, password: PASSWORD });
  const { accessToken, refreshToken } = login.body.data as { accessToken: string; refreshToken: string };
  return { userId, accessToken, refreshToken, auth: { Authorization: `Bearer ${accessToken}` } };
}
