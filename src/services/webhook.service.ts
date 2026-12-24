import { UnrecoverableError } from "bullmq";
import { logger } from "../lib/logger.js";
import { ValidationError } from "../lib/errors.js";
import type { Prisma } from "../generated/prisma/client.js";
import { queueWebhookEvent } from "../queues/webhook.queue.js";
import { webhookEventRepository } from "../repositories/webhook-event.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { documentImportedSchema, webhookEventSchema } from "../schemas/webhook.schema.js";
import { createDocument } from "./document.service.js";

// Step 1 (in the request): check, record, queue. Fast, so the provider gets its answer in time.
export async function receiveWebhook(provider: string, rawBody: Buffer) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new ValidationError("The webhook body is not valid JSON");
  }
  const result = webhookEventSchema.safeParse(parsed);
  if (!result.success) {
    throw new ValidationError(
      "Invalid webhook event",
      result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    );
  }
  const event = result.data;

  // Idempotency: the provider's event ID is the key. Processed before -> say OK, do nothing.
  const existing = await webhookEventRepository.findById(event.id);
  if (existing?.processedAt) return { duplicate: true };

  await webhookEventRepository.recordReceipt({
    id: event.id,
    provider,
    eventType: event.type,
    payload: event as unknown as Prisma.InputJsonValue,
  });
  await queueWebhookEvent(event.id);
  return { duplicate: false };
}

// Step 2 (in the worker): route the event to its handler.
// It can run again for the same event (a retry after a crash), so each handler must be idempotent.
export async function handleWebhookEvent({ id, eventType, payload }: { id: string; eventType: string; payload: Prisma.JsonValue }) {
  const data = (payload as { data?: unknown } | null)?.data;
  switch (eventType) {
    case "document.imported": {
      // An external system (a file store, an integration) sends a document to import.
      const parsed = documentImportedSchema.safeParse(data);
      // Bad data stays bad: no retry can repair it.
      if (!parsed.success) throw new UnrecoverableError("Invalid data for document.imported");
      const user = await userRepository.findById(parsed.data.userId);
      if (!user || user.deletedAt) throw new UnrecoverableError("Unknown user in document.imported");
      await createDocument({ ...parsed.data, sourceEventId: id });
      return;
    }
    default:
      // An unknown type is not an error: providers add new event types. Log it and accept it.
      logger.info({ event: "webhook:unhandled-type", eventType });
  }
}
