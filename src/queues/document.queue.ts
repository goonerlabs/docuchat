import { Queue } from "bullmq";
import { config } from "../lib/config.js";
import { logger } from "../lib/logger.js";
import { getCorrelationId } from "../lib/request-context.js";
import { withTimeout } from "../lib/with-timeout.js";
import { addJob, QUEUE_TIMEOUT_MS } from "./add-job.js";
import { queueOptions } from "./connection.js";

export const DOCUMENT_QUEUE = "document-processing";

// correlationId: the ID of the HTTP request that queued the job. The worker logs with it, so one
// search finds the upload request AND its background processing (week 4 day 4).
export type DocumentJobData = { documentId: string; userId: string; queuedAt: number; correlationId?: string };

let queue: Queue<DocumentJobData> | undefined;

export function getDocumentQueue(): Queue<DocumentJobData> {
  queue ??= new Queue<DocumentJobData>(DOCUMENT_QUEUE, {
    ...queueOptions(),
    defaultJobOptions: {
      // 3 attempts. Exponential backoff: wait 2 s, then 4 s (QUEUE_BACKOFF_MS x 2^n).
      // A database that is overloaded gets more time to recover after each failure.
      attempts: 3,
      backoff: { type: "exponential", delay: config.QUEUE_BACKOFF_MS },
      // Keep the last jobs for inspection in Bull Board; Redis removes the older ones.
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 500 },
    },
  });
  return queue;
}

const jobIdOf = (documentId: string) => `document-${documentId}`;

// The PRODUCER. It adds the job and returns at once: the API does not wait for the work.
// jobId = the document ID, so two adds for the same document make ONE job.
export async function queueDocumentForProcessing(documentId: string, userId: string) {
  const data = { documentId, userId, queuedAt: Date.now(), correlationId: getCorrelationId() };
  return addJob(getDocumentQueue(), "process-document", data, jobIdOf(documentId));
}

/** The progress of the job (10 %, 40 %, 100 %). Null: no job, or Redis gives no answer. */
export async function getDocumentProgress(documentId: string): Promise<number | object | null> {
  try {
    const job = await withTimeout(getDocumentQueue().getJob(jobIdOf(documentId)), QUEUE_TIMEOUT_MS);
    return (job?.progress as number | object | undefined) ?? null;
  } catch (err) {
    logger.warn({ event: "queue:progress-failed", documentId, err: (err as Error).message });
    return null;
  }
}
