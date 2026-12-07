import { Router } from "express";
import * as conversationController from "../controllers/conversation.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { requirePermission } from "../middleware/authorize.js";
import { apiLimiter, chatLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import {
  conversationParamsSchema,
  createConversationSchema,
  listConversationsSchema,
  sendMessageSchema,
} from "../schemas/conversation.schema.js";

// Messages are NESTED under conversations: a message has no meaning outside its conversation.
export const conversationRoutes = Router();
conversationRoutes.use(authenticate, apiLimiter);

/**
 * @openapi
 * /conversations:
 *   get:
 *     summary: My conversations, each with the last message and the message count
 *     tags: [Conversations]
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 100 } }
 *     responses:
 *       200: { description: A page of conversations }
 *   post:
 *     summary: Start a conversation (optional - about one document)
 *     tags: [Conversations]
 *     requestBody:
 *       content: { application/json: { schema: { type: object, properties: { title: { type: string }, documentId: { type: string } } } } }
 *     responses:
 *       201: { description: Created }
 *       422: { description: The document does not exist }
 * /conversations/{id}/messages:
 *   parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *   get:
 *     summary: The messages of a conversation, oldest first
 *     tags: [Conversations]
 *     responses:
 *       200: { description: A page of messages }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   post:
 *     summary: Send a message. The user message, the answer and the usage log are ONE transaction.
 *     tags: [Conversations]
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { type: object, required: [content], properties: { content: { type: string, maxLength: 10000 }, documentId: { type: string } } } } }
 *     responses:
 *       201: { description: "{ userMessage, assistantMessage }" }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { description: The document does not exist }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
conversationRoutes.get("/", requirePermission("conversations:read"), validate(listConversationsSchema), conversationController.list);
conversationRoutes.post("/", requirePermission("conversations:create"), validate(createConversationSchema), conversationController.create);
conversationRoutes.get(
  "/:id/messages",
  requirePermission("conversations:read"),
  validate(conversationParamsSchema),
  conversationController.listMessages,
);
conversationRoutes.post(
  "/:id/messages",
  chatLimiter, // each message will call the LLM: its own budget, per minute
  requirePermission("conversations:create"),
  validate(sendMessageSchema),
  conversationController.sendMessage,
);
