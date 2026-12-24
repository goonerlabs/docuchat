import type { Worker } from "bullmq";
import { logger } from "../lib/logger.js";
import { closeRedisConnection } from "./connection.js";
import { startDocumentWorker } from "./document.worker.js";
import { startWebhookWorker } from "./webhook.worker.js";

// Start all the workers. In development the API process runs them (RUN_WORKERS_IN_API=true).
// In production, run "npm run worker" as a SEPARATE process: heavy document work then cannot
// slow the API, and we can run 1 API and 3 workers (or the other way round).
let workers: Worker[] = [];

export function startWorkers() {
  workers = [startDocumentWorker(), startWebhookWorker()];
  logger.info({ event: "workers:started", count: workers.length });
  return workers;
}

// Stop cleanly: each worker completes its active job first (no job is cut in the middle).
export async function stopWorkers() {
  await Promise.all(workers.map((w) => w.close()));
  workers = [];
  await closeRedisConnection();
}
