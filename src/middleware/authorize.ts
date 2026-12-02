import type { NextFunction, Request, Response } from "express";
import { ForbiddenError, UnauthorizedError } from "../lib/errors.js";
import type { PermissionName } from "../lib/rbac-definition.js";
import { getUserPermissions } from "../services/rbac.service.js";

// 401 = we do not know who you are. 403 = we know you, but you do not have the permission.
//
// requirePermission("a", "b") needs ALL the permissions in the list.
// Note on the lesson: requirePermission("admin:documents:delete", "documents:delete") needs a
// permission that does not exist, so nobody can delete. Give only the permission you need.
export function requirePermission(...required: PermissionName[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new UnauthorizedError("Not authenticated");

    const granted = await getUserPermissions(req.user.id);
    // The controller can use the Set (for example: an admin sees all documents). No second query.
    req.permissions = granted;

    if (!required.every((p) => granted.has(p))) {
      // A general message: the client does not learn the names of our permissions.
      throw new ForbiddenError("You do not have the required permission");
    }
    next();
  };
}
