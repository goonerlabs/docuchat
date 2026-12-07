import { type Job, UnrecoverableError, Worker } from "bullmq";
import { DOC_EVENTS } from "../events/document.events.js";
import { estimateTokens, splitIntoChunks } from "../lib/chunker.js";
import { appEvents } from "../lib/events.js";
import { logger } from "../lib/logger.js";
import { documentsProcessed } from "../lib/metrics.js";
import { runWithContext } from "../lib/request-context.js";
import { documentRepository } from "../repositories/document.repository.js";
import { queueOptions } from "./connection.js";
import { moveToDeadLetter } from "./dead-letter.queue.js";
import { DOCUMENT_QUEUE, type DocumentJobData } from "./document.queue.js";

// Is this the LAST attempt? job.attemptsMade = the number of attempts that failed BEFORE this one.
export function isLastAttempt(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

// The work for one job: fetch -> chunk -> store -> status. Exported, so a unit test can call it.
// The job runs in the context of the request that queued it: each log line of the job has the
// same correlation ID as the upload request (a job from an old producer gets "job-<id>").
export function processDocumentJob(job: Job<DocumentJobData>) {
  const correlationId = job.data.correlationId ?? `job-${job.id}`;
  return runWithContext({ correlationId, userId: job.data.userId }, () => processDocument(job));
}

async function processDocument(job: Job<DocumentJobData>) {
  const started = Date.now();
  const { documentId, userId } = job.data;
  logger.info({ event: "job:document:start", documentId, attempt: job.attemptsMade + 1 });

  const doc = await documentRepository.findById(documentId);
  // A PERMANENT failure: no retry can bring the document back. UnrecoverableError tells BullMQ
  // to stop now, with no backoff waits, and our "failed" listener moves the job to the DLQ.
  if (!doc) throw new UnrecoverableError(`Document ${documentId} does not exist`);
  // Deleted after the upload: there is nothing to do. This is not a failure.
  if (doc.deletedAt) return { skipped: true as const, reason: "deleted" };

  await documentRepository.setStatus(documentId, "processing");
  try {
    await job.updateProgress(10);
    const chunks = splitIntoChunks(doc.content, 500).map((content) => ({
      content,
      tokenCount: estimateTokens(content),
    }));
    if (chunks.length === 0) throw new UnrecoverableError("The document has no text");
    await job.updateProgress(40);

    await documentRepository.replaceChunks(documentId, chunks);
    await job.updateProgress(100);

    appEvents.emit(DOC_EVENTS.PROCESSED, {
      userId,
      documentId,
      chunkCount: chunks.length,
      durationMs: Date.now() - started,
    });
    documentsProcessed.inc({ status: "success" });
    return { skipped: false as const, chunks: chunks.length };
  } catch (err) {
    // Set "failed" ONLY on the last attempt (or a permanent error). Before that, BullMQ retries,
    // and the user must not see "failed" for a document that will be ready in 4 seconds.
    if (err instanceof UnrecoverableError || isLastAttempt(job)) {
      await documentRepository.setStatus(documentId, "failed", (err as Error).message);
      documentsProcessed.inc({ status: "failed" }); // only the FINAL failure, not each retry
    } else {
      await documentRepository.setStatus(documentId, "pending");
    }
    throw err; // BullMQ must see the error, or it marks the job "completed".
  }
}

export function startDocumentWorker(): Worker<DocumentJobData> {
  const worker = new Worker<DocumentJobData>(DOCUMENT_QUEUE, processDocumentJob, {
    ...queueOptions(),
    // At most 3 documents at the same time. Start low; increase if the server is not busy.
    concurrency: 3,
  });

  worker.on("completed", (job, result) => {
    logger.info({ event: "job:document:completed", jobId: job.id, result });
  });

  worker.on("failed", async (job, err) => {
    if (!job) return;
    logger.warn({ event: "job:document:failed", jobId: job.id, attempt: job.attemptsMade, err: err.message });
    // In the "failed" event, attemptsMade already includes this attempt.
    const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
    if (exhausted || err instanceof UnrecoverableError || err.name === "UnrecoverableError") {
      await moveToDeadLetter({
        originalQueue: DOCUMENT_QUEUE,
        originalJobId: job.id,
        data: job.data,
        error: err.message,
        attempts: job.attemptsMade,
      }).catch((dlqErr) => logger.error({ event: "dlq:add-failed", err: dlqErr }));
    }
  });

  // REQUIRED: without an "error" listener, a Redis error is an unhandled error and stops Node.
  worker.on("error", (err) => logger.error({ event: "job:document:worker-error", err: err.message }));

  return worker;
}
