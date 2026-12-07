import { Router } from "express";
import * as authController from "../controllers/auth.controller.js";
import { authLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import { loginSchema, refreshTokenSchema, registerSchema } from "../schemas/auth.schema.js";

// Layer 1: a route connects a URL and a method to a controller function. No logic here.
// Auth is not CRUD on a resource: these are ACTIONS, so the URLs are verbs. That is acceptable.
export const authRoutes = Router();

/**
 * @openapi
 * /auth/register:
 *   post:
 *     summary: Register a new user (gets the default role "member")
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, password]
 *             properties:
 *               name: { type: string, example: Ada Lovelace }
 *               email: { type: string, format: email, example: ada@example.com }
 *               password: { type: string, minLength: 8, maxLength: 72, example: SecurePass1, description: "One uppercase letter and one number" }
 *     responses:
 *       201: { description: User created, content: { application/json: { schema: { $ref: '#/components/schemas/UserEnvelope' } } } }
 *       400: { $ref: '#/components/responses/ValidationError' }
 *       409: { description: Email already registered, content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } } }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
// authLimiter: 10 attempts in 15 minutes for each IP (login and register share the counter).
authRoutes.post("/register", authLimiter, validate(registerSchema), authController.register);

/**
 * @openapi
 * /auth/login:
 *   post:
 *     summary: Log in; get an access token (15 min) and a refresh token (7 days)
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string }
 *     responses:
 *       200: { description: The tokens and the user }
 *       400: { $ref: '#/components/responses/ValidationError' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
authRoutes.post("/login", authLimiter, validate(loginSchema), authController.login);

/**
 * @openapi
 * /auth/refresh:
 *   post:
 *     summary: Rotate the refresh token; get a new pair of tokens
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { $ref: '#/components/schemas/RefreshTokenBody' } } }
 *     responses:
 *       200: { description: A new access token and a new refresh token }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 * /auth/logout:
 *   post:
 *     summary: Revoke the refresh token (end this session)
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { $ref: '#/components/schemas/RefreshTokenBody' } } }
 *     responses:
 *       200: { description: Logged out (the same answer if the token is already gone) }
 */
authRoutes.post("/refresh", validate(refreshTokenSchema), authController.refresh);
authRoutes.post("/logout", validate(refreshTokenSchema), authController.logout);
