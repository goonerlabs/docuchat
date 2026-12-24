import { UnrecoverableError, Worker } from "bullmq";
import { logger } from "../lib/logger.js";
import { runWithContext } from "../lib/request-context.js";
import { webhookEventRepository } from "../repositories/webhook-event.repository.js";
import { handleWebhookEvent } from "../services/webhook.service.js";
import { queueOptions } from "./connection.js";
import { moveToDeadLetter } from "./dead-letter.queue.js";
import { WEBHOOK_QUEUE, type WebhookJobData } from "./webhook.queue.js";

export function startWebhookWorker() {
  const worker = new Worker<WebhookJobData>(
    WEBHOOK_QUEUE,
    (job) => runWithContext({ correlationId: job.data.correlationId ?? `job-${job.id}` }, async () => {
      const event = await webhookEventRepository.findById(job.data.eventId);
      if (!event) throw new UnrecoverableError(`Webhook event ${job.data.eventId} not found`);
      if (event.processedAt) return { duplicate: true }; // done before: do nothing

      try {
        await handleWebhookEvent(event);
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
