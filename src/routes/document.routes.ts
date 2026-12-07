import { Router } from "express";
import * as documentController from "../controllers/document.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { trackDocumentAccess } from "../middleware/abuse.js";
import { requirePermission } from "../middleware/authorize.js";
import { apiLimiter, uploadLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import {
  createDocumentSchema,
  documentParamsSchema,
  listDocumentsSchema,
  updateDocumentSchema,
} from "../schemas/document.schema.js";

// Read the route list and you see the access policy. No need to read the middleware.
// Order on each route: authenticate -> requirePermission -> validate -> controller.
export const documentRoutes = Router();
// apiLimiter AFTER authenticate: it needs the user and the tier.
documentRoutes.use(authenticate, apiLimiter);

/**
 * @openapi
 * /documents:
 *   get:
 *     summary: List my documents (an admin sees all). Paginated, with filters.
 *     tags: [Documents]
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1, minimum: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, minimum: 1, maximum: 100 } }
 *       - { in: query, name: status, schema: { type: string, enum: [pending, processing, ready, failed] } }
 *       - { in: query, name: search, schema: { type: string, maxLength: 200 }, description: Case-insensitive match in the title or the filename }
 *       - { in: query, name: sortBy, schema: { type: string, enum: [createdAt, title, chunkCount], default: createdAt } }
 *       - { in: query, name: sortOrder, schema: { type: string, enum: [asc, desc], default: desc } }
 *     responses:
 *       200: { description: "A page of documents; meta = { page, limit, total, totalPages }" }
 *       400: { $ref: '#/components/responses/ValidationError' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *   post:
 *     summary: Upload a document. Processing runs in the background (202).
 *     tags: [Documents]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, content]
 *             properties:
 *               title: { type: string, maxLength: 500, example: Employee handbook }
 *               content: { type: string, example: "Section 1. Leave policy ..." }
 *     responses:
 *       202: { description: "Accepted: status = pending. Poll /documents/{id}/processing-status" }
 *       400: { $ref: '#/components/responses/ValidationError' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       503: { description: The queue is not available }
 */
documentRoutes.get("/", requirePermission("documents:read"), validate(listDocumentsSchema), documentController.list);
// The upload limiter STACKS with apiLimiter: an upload uses both budgets.
documentRoutes.post(
  "/",
  uploadLimiter,
  requirePermission("documents:create"),
  validate(createDocumentSchema),
  documentController.create,
);

/**
 * @openapi
 * /documents/{id}:
 *   parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *   get:
 *     summary: One document, with its content
 *     tags: [Documents]
 *     responses:
 *       200: { description: The document }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   patch:
 *     summary: Change the title (a partial update)
 *     tags: [Documents]
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { type: object, required: [title], properties: { title: { type: string } } } } }
 *     responses:
 *       200: { description: The changed document }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   delete:
 *     summary: Soft-delete a document (admin only; the row and the chunks stay)
 *     tags: [Documents]
 *     responses:
 *       200: { description: Deleted }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 * /documents/{id}/processing-status:
 *   get:
 *     summary: The processing status and the job progress (for polling)
 *     tags: [Documents]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: "{ status, chunkCount, error, progress }" }
 *       404: { $ref: '#/components/responses/NotFound' }
 * /documents/{id}/restore:
 *   post:
 *     summary: Restore a soft-deleted document (admin only)
 *     tags: [Documents]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: Restored }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
documentRoutes.get(
  "/:id",
  requirePermission("documents:read"),
  validate(documentParamsSchema),
  trackDocumentAccess(), // after validate: the ID is known and checked
  documentController.get,
);
documentRoutes.get(
  "/:id/processing-status",
  requirePermission("documents:read"),
  validate(documentParamsSchema),
  documentController.processingStatus,
);
documentRoutes.patch("/:id", requirePermission("documents:update"), validate(updateDocumentSchema), documentController.update);
documentRoutes.delete("/:id", requirePermission("documents:delete"), validate(documentParamsSchema), documentController.remove);
documentRoutes.post(
  "/:id/restore",
  requirePermission("documents:delete"),
  validate(documentParamsSchema),
  documentController.restore,
);
