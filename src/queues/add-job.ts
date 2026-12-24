import type { Queue } from "bullmq";
import { ServiceUnavailableError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { withTimeout } from "../lib/with-timeout.js";

// BullMQ waits for ever when Redis is down. An HTTP request must not wait with it.
export const QUEUE_TIMEOUT_MS = 2000;

/**
 * Adds a job, so that the work runs after this call. One jobId is at most one waiting job.
 *
 * BullMQ keeps a finished job for inspection, and it IGNORES a new add with the same jobId. A webhook
 * that the provider sends again, or a restored document, would then never run. So the old job goes first.
 * An active job is locked: it stays, and the add is ignored (the work runs now).
 */
export async function addJob<T extends object>(queue: Queue<T>, name: string, data: T, jobId: string): Promise<string> {
  const add = async () => {
    await queue.remove(jobId);
    await (queue as Queue).add(name, data, { jobId });
  };
  try {
    await withTimeout(add(), QUEUE_TIMEOUT_MS);
    return jobId;
  } catch (err) {
    logger.error({ event: "queue:add-failed", queue: queue.name, jobId, err });
    throw new ServiceUnavailableError("Background processing is not available. Try again later.", "QUEUE_UNAVAILABLE");
  }
}
