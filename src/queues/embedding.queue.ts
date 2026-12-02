import { Queue, Worker } from "bullmq";
import { openai } from "../lib/http/openai.client.js";
import { logger } from "../lib/logger.js";
import { queueOptions } from "./connection.js";

// PREVIEW for week 4: embeddings for each chunk. The API has a rate limit (for example 100 calls
// a minute), and one document can have 500 chunks. The worker's "limiter" spreads the calls:
// at most 100 jobs each 60 s, however many jobs wait. The work is async, so slower is acceptable.
export const EMBEDDING_QUEUE = "embedding-generation";

export const EMBEDDING_RATE_LIMIT = { max: 100, duration: 60_000 };

let queue: Queue | undefined;
export function getEmbeddingQueue(): Queue {
  queue ??= new Queue(EMBEDDING_QUEUE, {
    ...queueOptions(),
    defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: { count: 500 } },
  });
  return queue;
}

// Not started until week 4 (it needs OPENAI_API_KEY and the vector column).
export function startEmbeddingWorker() {
  const worker = new Worker(
    EMBEDDING_QUEUE,
    async (job) => openai.fire("/embeddings", { input: job.data.text, model: "text-embedding-3-small" }),
    { ...queueOptions(), concurrency: 5, limiter: EMBEDDING_RATE_LIMIT },
  );
  worker.on("error", (err) => logger.error({ event: "job:embedding:worker-error", err: err.message }));
  return worker;
}
