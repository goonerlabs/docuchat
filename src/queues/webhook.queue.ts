import { Queue, UnrecoverableError, Worker } from "bullmq";
import { logger } from "../lib/logger.js";
import { webhookEventRepository } from "../repositories/webhook-event.repository.js";
import { handleWebhookEvent } from "../services/webhook.service.js";
import { config } from "../lib/config.js";
import { getCorrelationId, runWithContext } from "../lib/request-context.js";
import { queueOptions } from "./connection.js";
import { moveToDeadLetter } from "./dead-letter.queue.js";

// Why a QUEUE for webhooks (a change from the lesson)?
// The lesson answers 202 and then does the work in the same request. But after a 2xx the
// provider thinks that the delivery succeeded, and it does NOT send again. If the work then
// fails (or the process stops), the event is lost. In Redis, the job survives a crash and
// BullMQ retries it. The provider gets its fast 202, and the work is durable.
export const WEBHOOK_QUEUE = "webhook-processing";

let queue: Queue | undefined;
export function getWebhookQueue(): Queue {
  queue ??= new Queue(WEBHOOK_QUEUE, {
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

// jobId = the event ID: two deliveries at the SAME moment make one job, not two.
export async function queueWebhookEvent(eventId: string) {
  await getWebhookQueue().add(
    "process-webhook",
    { eventId, correlationId: getCorrelationId() },
    { jobId: `webhook-${eventId}` },
  );
}

export function startWebhookWorker() {
  const worker = new Worker<{ eventId: string; correlationId?: string }>(
    WEBHOOK_QUEUE,
    (job) => runWithContext({ correlationId: job.data.correlationId ?? `job-${job.id}` }, async () => {
      const event = await webhookEventRepository.findById(job.data.eventId);
      if (!event) throw new UnrecoverableError(`Webhook event ${job.data.eventId} not found`);
      if (event.processedAt) return { duplicate: true }; // done before: do nothing

      try {
        await handleWebhookEvent(event.eventType, event.payload);
      } catch (err) {
        await webhookEventRepository.recordFailure(event.id, (err as Error).message);
        throw err;
      }
      // processedAt ONLY after the work succeeded. A failure leaves it null, so a retry runs again.
      await webhookEventRepository.markProcessed(event.id);
      return { duplicate: false };
    }),
    { ...queueOptions(), concurrency: 5 },
  );

  worker.on("failed", async (job, err) => {
    if (!job) return;
    if (job.attemptsMade >= (job.opts.attempts ?? 1) || err.name === "UnrecoverableError") {
      await moveToDeadLetter({
        originalQueue: WEBHOOK_QUEUE,
        originalJobId: job.id,
        data: job.data,
        error: err.message,
        attempts: job.attemptsMade,
      }).catch((e) => logger.error({ event: "dlq:add-failed", err: e }));
    }
  });
  worker.on("error", (err) => logger.error({ event: "job:webhook:worker-error", err: err.message }));
  return worker;
}
