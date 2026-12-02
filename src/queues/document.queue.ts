import { Queue } from "bullmq";
import { config } from "../lib/config.js";
import { queueOptions } from "./connection.js";

export const DOCUMENT_QUEUE = "document-processing";

export type DocumentJobData = { documentId: string; userId: string; queuedAt: number };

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

// The PRODUCER. It adds the job and returns at once: the API does not wait for the work.
// jobId = the document ID, so two adds for the same document make ONE job (BullMQ ignores
// a second add with the same ID while the first job is still kept).
export async function queueDocumentForProcessing(documentId: string, userId: string) {
  const job = await getDocumentQueue().add(
    "process-document",
    { documentId, userId, queuedAt: Date.now() },
    { jobId: `document-${documentId}` },
  );
  return job.id;
}
