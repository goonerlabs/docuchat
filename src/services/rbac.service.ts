import { appEvents } from "../lib/events.js";
import { ConflictError, NotFoundError, UnprocessableError } from "../lib/errors.js";
import { rbacRepository } from "../repositories/rbac.repository.js";
import { userRepository } from "../repositories/user.repository.js";

export const ADMIN_EVENTS = {
  ROLE_ASSIGNED: "admin:role-assigned",
  ROLE_REVOKED: "admin:role-revoked",
} as const;

// All the permissions of a user, as one Set (the union of the permissions of each role).
// Week 3 (caching) keeps this Set in Redis, so most requests need no database query.
export async function getUserPermissions(userId: string): Promise<Set<string>> {
  return new Set(await rbacRepository.findPermissionNames(userId));
}

export async function listRoles() {
  const roles = await rbacRepository.listRolesWithPermissions();
  return roles.map((role) => ({
    id: role.id,
    name: role.name,
    description: role.description,
    isDefault: role.isDefault,
    userCount: role._count.users,
    permissions: role.permissions.map((rp) => rp.permission.name).sort(),
  }));
}

export async function assignRole(data: { userId: string; roleName: string; assignedBy: string }) {
  const user = await userRepository.findById(data.userId);
  if (!user || user.deletedAt) throw new NotFoundError("User not found");

  const role = await rbacRepository.findRoleByName(data.roleName);
  // 422: the JSON is correct, but the role in it does not exist (a business rule).
  if (!role) throw new UnprocessableError(`Role '${data.roleName}' does not exist`);

  await rbacRepository.assignRole({ userId: user.id, roleId: role.id, assignedBy: data.assignedBy });

  // The audit log is a side effect: the listener writes it (events/admin.events.ts).
  appEvents.emit(ADMIN_EVENTS.ROLE_ASSIGNED, {
    targetUserId: user.id,
    roleName: role.name,
    assignedBy: data.assignedBy,
  });
  return { userId: user.id, roles: await rbacRepository.findRoleNames(user.id) };
}

export async function revokeRole(data: { userId: string; roleName: string; revokedBy: string }) {
  const role = await rbacRepository.findRoleByName(data.roleName);
  if (!role) throw new NotFoundError("Role not found");

  // Safety rule (not in the lesson): the system must always have one admin.
  // Without it, the last admin can lock everyone out of the admin routes.
  if (role.name === "admin" && (await rbacRepository.countUsersWithRole(role.id)) <= 1) {
    const roles = await rbacRepository.findRoleNames(data.userId);
    if (roles.includes("admin")) throw new ConflictError("Cannot revoke the last admin", "LAST_ADMIN");
  }

  const removed = await rbacRepository.revokeRole(data.userId, role.id);
  if (removed.count === 0) throw new NotFoundError("The user does not have this role");

  appEvents.emit(ADMIN_EVENTS.ROLE_REVOKED, {
    targetUserId: data.userId,
    roleName: role.name,
    revokedBy: data.revokedBy,
  });
  return { userId: data.userId, roles: await rbacRepository.findRoleNames(data.userId) };
}
