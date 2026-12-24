import crypto from "node:crypto";
import { Queue } from "bullmq";
import { config } from "../lib/config.js";
import { getCorrelationId } from "../lib/request-context.js";
import { addJob } from "./add-job.js";
import { queueOptions } from "./connection.js";

// Why a QUEUE for webhooks (a change from the lesson)?
// The lesson answers 202 and then does the work in the same request. But after a 2xx the
// provider thinks that the delivery succeeded, and it does NOT send again. If the work then
// fails (or the process stops), the event is lost. In Redis, the job survives a crash and
// BullMQ retries it. The provider gets its fast 202, and the work is durable.
export const WEBHOOK_QUEUE = "webhook-processing";

export type WebhookJobData = { eventId: string; correlationId?: string };

let queue: Queue<WebhookJobData> | undefined;
export function getWebhookQueue(): Queue<WebhookJobData> {
  queue ??= new Queue<WebhookJobData>(WEBHOOK_QUEUE, {
    ...queueOptions(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: config.QUEUE_BACKOFF_MS },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1000 },
    },
  });
  return queue;
}

// jobId = a hash of the event ID: two deliveries at the SAME moment make one job, not two.
// A hash, because the provider chooses the ID, and BullMQ refuses some characters (":") in a jobId.
export async function queueWebhookEvent(eventId: string) {
  const jobId = `webhook-${crypto.createHash("sha256").update(eventId).digest("hex")}`;
  await addJob(getWebhookQueue(), "process-webhook", { eventId, correlationId: getCorrelationId() }, jobId);
}
