import type { Queue } from "bullmq";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";
import { withTimeout } from "./with-timeout.js";

// Prometheus metrics (week 4 day 4, lesson 4.2). Logs say what happened to ONE request;
// metrics say what happens to the WHOLE system: rates, percentiles, counts.
// Prometheus PULLS: it reads GET /metrics each 15 s and keeps the history.
//
// Our own Registry, not the global default one: a test (or a second import) cannot register a
// metric twice, and only our metrics are on the page.
export const metricsRegistry = new Registry();

// Node.js process metrics: event-loop lag, heap, CPU, open handles, GC.
collectDefaultMetrics({ register: metricsRegistry, prefix: "docuchat_" });

// COUNTER: only goes up (it starts at 0 when the process starts). Prometheus computes the rate.
export const httpRequestsTotal = new Counter({
  name: "docuchat_http_requests_total",
  help: "HTTP requests, by method, route pattern and status code",
  labelNames: ["method", "route", "status_code"] as const,
  registers: [metricsRegistry],
});

// HISTOGRAM: the distribution in buckets, so Prometheus can compute p50, p95 and p99.
// An average hides the slow requests; p99 shows them.
export const httpRequestDuration = new Histogram({
  name: "docuchat_http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route"] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

export const documentsProcessed = new Counter({
  name: "docuchat_documents_processed_total",
  help: "Documents processed by the worker (in this process), by result",
  labelNames: ["status"] as const, // success | failed
  registers: [metricsRegistry],
});

export const cacheOperations = new Counter({
  name: "docuchat_cache_operations_total",
  help: "Cache reads, by result",
  labelNames: ["operation", "result"] as const, // get: hit | miss | error
  registers: [metricsRegistry],
});

export const rateLimitRejections = new Counter({
  name: "docuchat_rate_limit_rejections_total",
  help: "Requests refused with 429, by limiter",
  labelNames: ["limiter"] as const,
  registers: [metricsRegistry],
});

// GAUGE: goes up and down. The job counts come from REDIS when Prometheus reads /metrics, so
// they are correct even when the workers run in another process.
type QueueLike = Pick<Queue, "name" | "getJobCounts">;
let queuesForMetrics: () => QueueLike[] = () => [];

export function registerQueuesForMetrics(get: () => QueueLike[]) {
  queuesForMetrics = get;
}

// Without a limit, /metrics hangs when Redis is down: then all the other metrics are lost too.
const QUEUE_COUNT_TIMEOUT_MS = 2000;

export const queueJobs = new Gauge({
  name: "docuchat_queue_jobs",
  help: "Jobs in each queue, by state",
  labelNames: ["queue", "state"] as const,
  registers: [metricsRegistry],
  async collect() {
    this.reset();
    const read = async (queue: QueueLike) => {
      try {
        const counts = await withTimeout(queue.getJobCounts("waiting", "active", "delayed", "failed"), QUEUE_COUNT_TIMEOUT_MS);
        for (const [state, n] of Object.entries(counts)) this.set({ queue: queue.name, state }, n);
      } catch {
        // Redis is down: no value for this queue (the readiness check reports the problem).
      }
    };
    await Promise.all(queuesForMetrics().map(read));
  },
});

// A route label must have FEW values. "/api/v1/documents/cm3k...": one series per document ID
// (cardinality explosion) fills the memory of Prometheus. So the label is the PATTERN of the route,
// "/api/v1/documents/:id". A replace of "things that look like an ID" is not enough: a client can send
// "/documents/junk-1", "/documents/junk-2", ... and make a new series with each request.
// A request that matched NO route (a 404 scan of random URLs) gets one label: "unmatched".
const segments = (path: string) => path.split("/").filter(Boolean);

/** routePath: the pattern in the router ("/:id"). path: the full request path. The mount path is fixed text. */
export function routeLabel(routePath: unknown, path: string): string {
  if (typeof routePath !== "string") return "unmatched";
  const pattern = segments(routePath);
  const all = segments(path);
  const mount = all.slice(0, Math.max(0, all.length - pattern.length)).map((s) => s.toLowerCase()); // Express ignores the case
  return `/${[...mount, ...pattern].join("/")}`;
}
