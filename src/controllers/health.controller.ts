import crypto from "node:crypto";
import type { Request, Response } from "express";
import { config } from "../lib/config.js";
import { metricsRegistry } from "../lib/metrics.js";
import * as healthService from "../services/health.service.js";

// The health and metrics answers are for machines (a load balancer, Prometheus), so they use
// the format those tools expect, not the API envelope.

export function live(_req: Request, res: Response) {
  res.set("Cache-Control", "no-store").json(healthService.liveness());
}

export async function ready(_req: Request, res: Response) {
  const { ready, body } = await healthService.readiness();
  // 503 tells the load balancer: send the traffic somewhere else.
  res.set("Cache-Control", "no-store").status(ready ? 200 : 503).json(body);
}

// /metrics shows the routes, the traffic and the error rates: not for the public internet.
// - METRICS_TOKEN set: only "Authorization: Bearer <token>" (compared in constant time).
// - No token in production: 404, the endpoint does not exist.
// - No token in development and test: open.
function metricsAllowed(req: Request): boolean {
  const token = config.METRICS_TOKEN;
  if (!token) return config.NODE_ENV !== "production";
  const given = Buffer.from(req.headers.authorization?.replace(/^Bearer /, "") ?? "");
  const expected = Buffer.from(token);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export async function metrics(req: Request, res: Response) {
  if (!metricsAllowed(req)) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: `Route GET ${req.path} not found` } });
    return;
  }
  res.set("Content-Type", metricsRegistry.contentType);
  res.send(await metricsRegistry.metrics());
}
