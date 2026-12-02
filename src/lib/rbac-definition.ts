// The roles and permissions of DocuChat: ONE source for the seed and the tests.
// A permission is "resource:action". A role is a named group of permissions.
//
// Product decisions (week 2 day 1):
// - A member can create and update documents, but NOT delete them. A delete is expensive
//   when the chunks and the embeddings are already made, so only an admin can delete.
// - The tier (free/pro/enterprise) is NOT a role. Tier = how much (quotas).
//   Role = what (access). Two problems, two systems.

export const PERMISSIONS = [
  { name: "documents:create", resource: "documents", action: "create", description: "Upload documents" },
  { name: "documents:read", resource: "documents", action: "read", description: "View documents" },
  { name: "documents:update", resource: "documents", action: "update", description: "Edit document metadata" },
  { name: "documents:delete", resource: "documents", action: "delete", description: "Delete documents" },
  { name: "conversations:create", resource: "conversations", action: "create", description: "Start conversations and send messages" },
  { name: "conversations:read", resource: "conversations", action: "read", description: "View conversations" },
  { name: "users:read", resource: "users", action: "read", description: "View the user list" },
  { name: "users:manage", resource: "users", action: "manage", description: "Manage user accounts; see all data" },
  { name: "roles:manage", resource: "roles", action: "manage", description: "Assign and revoke roles" },
] as const;

export type PermissionName = (typeof PERMISSIONS)[number]["name"];

export const ROLES: { name: string; description: string; isDefault: boolean; permissions: PermissionName[] }[] = [
  {
    name: "admin",
    description: "Full system access",
    isDefault: false,
    permissions: PERMISSIONS.map((p) => p.name),
  },
  {
    name: "member",
    description: "Standard user",
    isDefault: true,
    permissions: ["documents:create", "documents:read", "documents:update", "conversations:create", "conversations:read"],
  },
  {
    name: "viewer",
    description: "Read-only access",
    isDefault: false,
    permissions: ["documents:read", "conversations:read"],
  },
];
