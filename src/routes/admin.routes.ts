import { Router } from "express";
import * as adminController from "../controllers/admin.controller.js";
import * as userController from "../controllers/user.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { requirePermission } from "../middleware/authorize.js";
import { apiLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import { assignRoleSchema, revokeRoleSchema } from "../schemas/admin.schema.js";

export const adminRoutes = Router();

// Each admin route: authenticate (who are you?), then requirePermission (may you?).
adminRoutes.use(authenticate, apiLimiter);

/**
 * @openapi
 * /admin/users:
 *   get:
 *     summary: List the active users and their roles
 *     tags: [Admin]
 *     responses:
 *       200: { description: The users }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
adminRoutes.get("/users", requirePermission("users:read"), userController.listUsers);

/**
 * @openapi
 * /admin/roles:
 *   get:
 *     summary: List the roles with their permissions and user counts
 *     tags: [Admin]
 *     responses:
 *       200: { description: The roles }
 *       403: { $ref: '#/components/responses/Forbidden' }
 * /admin/users/{userId}/roles:
 *   post:
 *     summary: Give a role to a user (audit-logged)
 *     tags: [Admin]
 *     parameters: [{ in: path, name: userId, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { type: object, required: [roleName], properties: { roleName: { type: string, enum: [admin, member, viewer] } } } } }
 *     responses:
 *       200: { description: The user's roles after the change }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { description: The role does not exist }
 * /admin/users/{userId}/roles/{roleName}:
 *   delete:
 *     summary: Take a role from a user (audit-logged). The last admin cannot be removed.
 *     tags: [Admin]
 *     parameters:
 *       - { in: path, name: userId, required: true, schema: { type: string } }
 *       - { in: path, name: roleName, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: The user's roles after the change }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { description: This is the last admin }
 */
adminRoutes.get("/roles", requirePermission("roles:manage"), adminController.listRoles);
adminRoutes.post("/users/:userId/roles", requirePermission("roles:manage"), validate(assignRoleSchema), adminController.assignRole);
adminRoutes.delete(
  "/users/:userId/roles/:roleName",
  requirePermission("roles:manage"),
  validate(revokeRoleSchema),
  adminController.revokeRole,
);
