import { Router } from "express";
import * as userController from "../controllers/user.controller.js";
import { authenticate } from "../middleware/authenticate.js";

export const userRoutes = Router();

/**
 * @openapi
 * /users/me:
 *   get:
 *     summary: My profile, with my roles and my permissions
 *     tags: [Users]
 *     responses:
 *       200: { description: The profile }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
userRoutes.get("/me", authenticate, userController.me);
