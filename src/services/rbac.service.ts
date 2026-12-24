import { CACHE_TTL, cacheDel, cacheGetOrSet, cacheKeys } from "../lib/cache.js";
import { appEvents } from "../lib/events.js";
import { ConflictError, NotFoundError, ServiceUnavailableError, UnprocessableError } from "../lib/errors.js";
import { rbacRepository } from "../repositories/rbac.repository.js";
import { userRepository } from "../repositories/user.repository.js";

export const ADMIN_EVENTS = {
  ROLE_ASSIGNED: "admin:role-assigned",
  ROLE_REVOKED: "admin:role-revoked",
} as const;

// All the permissions of a user, as one Set (the union of the permissions of each role).
// requirePermission calls this on EACH protected request. The database query joins 4 tables
// (UserRole -> Role -> RolePermission -> Permission), so the list is cached for 5 minutes.
export async function getUserPermissions(userId: string): Promise<Set<string>> {
  const names = await cacheGetOrSet(cacheKeys.permissions(userId), CACHE_TTL.PERMISSIONS, () =>
    rbacRepository.findPermissionNames(userId),
  );
  return new Set(names);
}

// A role change must work AT ONCE, not after the TTL. So the service AWAITS the invalidation
// before it answers. (The lesson does it in an event listener, which runs after the answer and
// hides its errors: a revoked admin could keep the access for up to 5 minutes.)
// Call this also after a role change that does not go through this service (a script, a seed).
export async function invalidateUserPermissions(userId: string) {
  if (await cacheDel(cacheKeys.permissions(userId))) return;
  // The database change is done, but "success" would be false: the old permissions can still work.
  throw new ServiceUnavailableError(
    "The role changed, but the old permissions can stay active for up to 5 minutes. Send the request again.",
    "PERMISSION_CACHE_UNAVAILABLE",
  );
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
  // Before the invalidation, which can fail: the role did change, so the audit must show it.
  appEvents.emit(ADMIN_EVENTS.ROLE_ASSIGNED, {
    targetUserId: user.id,
    roleName: role.name,
    assignedBy: data.assignedBy,
  });
  await invalidateUserPermissions(user.id);
  return { userId: user.id, roles: await rbacRepository.findRoleNames(user.id) };
}

export async function revokeRole(data: { userId: string; roleName: string; revokedBy: string }) {
  const role = await rbacRepository.findRoleByName(data.roleName);
  if (!role) throw new NotFoundError("Role not found");

  // Safety rule (not in the lesson): the system must always have one admin.
  // Without it, the last admin can lock everyone out of the admin routes.
  const result = await rbacRepository.revokeRole(data.userId, role.id, { keepLast: role.name === "admin" });
  if (result === "last") throw new ConflictError("Cannot revoke the last admin", "LAST_ADMIN");
  if (result === "removed") {
    appEvents.emit(ADMIN_EVENTS.ROLE_REVOKED, {
      targetUserId: data.userId,
      roleName: role.name,
      revokedBy: data.revokedBy,
    });
  }
  // Also when there was nothing to remove: a second try after a 503 must still clean the cache.
  await invalidateUserPermissions(data.userId);
  if (result === "not-assigned") throw new NotFoundError("The user does not have this role");

  return { userId: data.userId, roles: await rbacRepository.findRoleNames(data.userId) };
}
