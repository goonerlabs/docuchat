import { app } from "./app.js";
import { closeCacheRedis } from "./lib/cache.js";
import { config } from "./lib/config.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { closeRedisConnection } from "./queues/connection.js";
import { startWorkers, stopWorkers } from "./queues/workers.js";

// app.ts makes the application. This file starts it on a port.
// The tests import "app" and need no port.
const server = app.listen(config.PORT, () => {
  logger.info({ event: "server:started", port: config.PORT, environment: config.NODE_ENV });
});

if (config.RUN_WORKERS_IN_API) startWorkers();

// Stop cleanly: complete the open requests and the active jobs, then close the pools.
function shutdown(signal: string) {
  logger.info({ event: "server:stopping", signal });
  server.close(async () => {
    if (config.RUN_WORKERS_IN_API) await stopWorkers();
    await closeRedisConnection();
    await closeCacheRedis();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
