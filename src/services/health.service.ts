import { getCacheRedis } from "../lib/cache.js";
import { logger } from "../lib/logger.js";
import { healthRepository } from "../repositories/health.repository.js";

// Liveness and readiness (week 4 day 4, lesson 4.3).
// LIVENESS: is the process alive? No dependency check: if the database is down, a restart of
// the API does not repair it, and a restart loop of every instance makes the outage worse.
// READINESS: can this instance serve requests NOW? It checks the database and Redis. On a
// failure the load balancer sends the traffic to other instances, and nothing restarts.

export type CheckResult = { status: "ok" | "error"; latencyMs: number };
type Check = () => Promise<unknown>;

const CHECK_TIMEOUT_MS = 2000;

// A check that hangs is a failed check. Without a timeout, a dead database makes the probe
// wait for minutes, and the load balancer never gets its answer.
async function runCheck(name: string, check: Check): Promise<CheckResult> {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout after ${CHECK_TIMEOUT_MS} ms`)), CHECK_TIMEOUT_MS);
      }),
    ]);
    return { status: "ok", latencyMs: Date.now() - started };
  } catch (err) {
    // The details go to the LOG, not to the answer: an error text can show hosts and users.
    logger.error({ event: "health:check-failed", check: name, err });
    return { status: "error", latencyMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export const defaultChecks: Record<string, Check> = {
  database: () => healthRepository.ping(),
  redis: () => getCacheRedis().ping(),
};

export function liveness() {
  return { status: "ok" as const, timestamp: new Date().toISOString(), uptimeSeconds: Math.round(process.uptime()) };
}

export async function readiness(checks: Record<string, Check> = defaultChecks) {
  const names = Object.keys(checks);
  // In PARALLEL: the probe waits for the slowest check, not for the sum.
  const results = await Promise.all(names.map((n) => runCheck(n, checks[n]!)));
  const byName = Object.fromEntries(names.map((n, i) => [n, results[i]!]));
  const ready = results.every((r) => r.status === "ok");
  return { ready, body: { status: ready ? "ok" : "degraded", timestamp: new Date().toISOString(), checks: byName } };
}
