import "dotenv/config";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/lib/prisma.js";
import { rbacRepository } from "../src/repositories/rbac.repository.js";

// npm run db:seed
// 1. The roles and permissions (always). Safe to run many times: each write is an upsert.
// 2. An admin user, only when SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are in .env
//    (no password in the code).
async function main() {
  await rbacRepository.sync();
  console.log("RBAC is ready: 3 roles (admin, member, viewer), 9 permissions.");

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    console.log("Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env to make an admin user.");
    return;
  }

  const passwordHash = await hashPassword(password);
  const admin = await prisma.user.upsert({
    where: { email },
    update: { passwordHash },
    create: { name: "Admin", email, passwordHash, tier: "enterprise" },
  });
  const adminRole = await rbacRepository.findRoleByName("admin");
  await rbacRepository.assignRole({ userId: admin.id, roleId: adminRole!.id });
  console.log(`Admin user is ready: ${admin.email}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
