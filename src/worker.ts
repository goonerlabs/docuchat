import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { startWorkers, stopWorkers } from "./queues/workers.js";

// The worker process: "npm run worker". No HTTP server, only the queue workers.
startWorkers();

async function shutdown(signal: string) {
  logger.info({ event: "worker:stopping", signal });
  await stopWorkers();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
