import type { NextFunction, Request, Response } from "express";
import { httpRequestDuration, httpRequestsTotal, routeLabel } from "../lib/metrics.js";

// Counts each request and measures its time. The labels are set at "finish": only then do we
// know the status and whether a route matched. (The lesson reads req.route at the START, where
// it is always undefined in an app-level middleware.)
export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path === "/metrics") return next(); // the scrape itself is not traffic
  const end = httpRequestDuration.startTimer();
  res.on("finish", () => {
    const route = routeLabel(Boolean(req.route), req.originalUrl.split("?")[0] ?? "");
    httpRequestsTotal.inc({ method: req.method, route, status_code: String(res.statusCode) });
    end({ method: req.method, route });
  });
  next();
}
