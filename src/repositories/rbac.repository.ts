import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { PERMISSIONS, ROLES } from "../lib/rbac-definition.js";

type Tx = Prisma.TransactionClient;

export const rbacRepository = {
  // ONE query loads UserRole -> Role -> RolePermission -> Permission (nested include).
  async findPermissionNames(userId: string): Promise<string[]> {
    const userRoles = await prisma.userRole.findMany({
      where: { userId },
      select: { role: { select: { permissions: { select: { permission: { select: { name: true } } } } } } },
    });
    // The lesson code loops over "roles" and "ur.permissions". The data is at ur.role.permissions.
    return userRoles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.name));
  },

  async findRoleNames(userId: string): Promise<string[]> {
    const rows = await prisma.userRole.findMany({ where: { userId }, select: { role: { select: { name: true } } } });
    return rows.map((r) => r.role.name).sort();
  },

  async findDefaultRole(tx: Tx = prisma) {
    return tx.role.findFirst({ where: { isDefault: true } });
  },

  async findRoleByName(name: string) {
    return prisma.role.findUnique({ where: { name } });
  },

  async listRolesWithPermissions() {
    return prisma.role.findMany({
      orderBy: { name: "asc" },
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
    });
  },

  async assignRole(data: { userId: string; roleId: string; assignedBy?: string }, tx: Tx = prisma) {
    // upsert: a second assignment of the same role changes nothing (idempotent).
    return tx.userRole.upsert({
      where: { userId_roleId: { userId: data.userId, roleId: data.roleId } },
      update: {},
      create: data,
    });
  },

  /** keepLast: do not remove the role from the last active user that has it. */
  async revokeRole(userId: string, roleId: string, { keepLast = false } = {}): Promise<"removed" | "not-assigned" | "last"> {
    return prisma.$transaction(async (tx) => {
      if (keepLast) {
        // Lock the role row. Two revokes at the same moment run one after the other, so each one counts
        // the real number. Without the lock, both can see "2 admins" and both remove one.
        await tx.$queryRaw`SELECT "id" FROM "Role" WHERE "id" = ${roleId} FOR UPDATE`;
        const has = await tx.userRole.count({ where: { userId, roleId } });
        const others = await tx.userRole.count({ where: { roleId, userId: { not: userId }, user: { isActive: true, deletedAt: null } } });
        if (has && others === 0) return "last";
      }
      const { count } = await tx.userRole.deleteMany({ where: { userId, roleId } });
      return count ? "removed" : "not-assigned";
    });
  },

  // Makes the database match rbac-definition.ts. Safe to run many times (upserts).
  async sync(tx: Tx = prisma) {
    const permissionIds: Record<string, string> = {};
    for (const p of PERMISSIONS) {
      const row = await tx.permission.upsert({
        where: { name: p.name },
        update: { description: p.description },
        create: p,
      });
      permissionIds[p.name] = row.id;
    }
    for (const r of ROLES) {
      const role = await tx.role.upsert({
        where: { name: r.name },
        update: { description: r.description, isDefault: r.isDefault },
        create: { name: r.name, description: r.description, isDefault: r.isDefault },
      });
      // The role gets exactly the permissions in the definition: remove the others, add the missing ones.
      const wanted = r.permissions.map((name) => permissionIds[name]!);
      await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: wanted } } });
      await tx.rolePermission.createMany({
        data: wanted.map((permissionId) => ({ roleId: role.id, permissionId })),
        skipDuplicates: true,
      });
    }
  },
};
