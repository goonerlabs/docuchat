import { Redis } from "ioredis";
import { config } from "../lib/config.js";
import { logger } from "../lib/logger.js";

// ONE Redis connection for all the queues (producers) of this process.
// It is made at the first use, not at import: a test or a script that never uses a queue
// needs no Redis.
//
// maxRetriesPerRequest: null is REQUIRED by BullMQ. Without it, ioredis stops a blocking
// command of BullMQ with an error after some retries.
let connection: Redis | undefined;

export function getRedisConnection(): Redis {
  if (!connection) {
    connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    connection.on("error", (err) => logger.error({ event: "redis:error", err: err.message }));
  }
  return connection;
}

// The common options for each Queue and Worker.
export function queueOptions() {
  return { connection: getRedisConnection(), prefix: config.QUEUE_PREFIX };
}

export async function closeRedisConnection() {
  if (connection) {
    await connection.quit().catch(() => undefined);
    connection = undefined;
  }
}
