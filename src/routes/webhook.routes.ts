import { Router } from "express";
import { config } from "../lib/config.js";
import { sendData } from "../lib/http-response.js";
import { verifyWebhookSignature } from "../middleware/verify-webhook.js";
import { receiveWebhook } from "../services/webhook.service.js";

// app.ts mounts this router with express.raw() BEFORE express.json(): req.body is a Buffer here.
export const webhookRoutes = Router();

/**
 * @openapi
 * /webhooks/example:
 *   post:
 *     summary: Receive an event from an external provider (HMAC-SHA256 signed)
 *     description: |
 *       The header X-Webhook-Signature = hex(HMAC-SHA256(raw body, WEBHOOK_SECRET)).
 *       Each event ID is processed once; a second delivery answers 200 with duplicate = true.
 *     tags: [Webhooks]
 *     security: []
 *     servers: [{ url: / }]
 *     parameters: [{ in: header, name: X-Webhook-Signature, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id, type]
 *             properties:
 *               id: { type: string, example: evt_123 }
 *               type: { type: string, example: document.imported }
 *               data: { type: object }
 *     responses:
 *       202: { description: Accepted and queued }
 *       200: { description: Duplicate - already processed }
 *       401: { description: Missing or invalid signature }
 */
webhookRoutes.post(
  "/example",
  verifyWebhookSignature(() => config.WEBHOOK_SECRET, "X-Webhook-Signature"),
  async (req, res) => {
    const result = await receiveWebhook("example", req.rawBody!);
    // Answer FAST. A provider that waits too long thinks the delivery failed and sends it again.
    sendData(res, { received: true, duplicate: result.duplicate }, result.duplicate ? 200 : 202);
  },
);
