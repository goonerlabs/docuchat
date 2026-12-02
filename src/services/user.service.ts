import { NotFoundError } from "../lib/errors.js";
import { rbacRepository } from "../repositories/rbac.repository.js";
import { userRepository } from "../repositories/user.repository.js";

export async function getProfile(userId: string) {
  const user = await userRepository.findById(userId);
  if (!user || user.deletedAt) throw new NotFoundError("User not found");

  const [roles, permissions] = await Promise.all([
    rbacRepository.findRoleNames(user.id),
    rbacRepository.findPermissionNames(user.id),
  ]);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    tier: user.tier,
    roles,
    // The frontend uses this list to show or hide buttons. The backend still checks each request:
    // a hidden button is not security, because a client can call the API directly.
    permissions: [...new Set(permissions)].sort(),
    createdAt: user.createdAt,
  };
}

export async function listUsers() {
  const users = await userRepository.listActive();
  return users.map(({ roles, ...user }) => ({ ...user, roles: roles.map((r) => r.role.name).sort() }));
}
