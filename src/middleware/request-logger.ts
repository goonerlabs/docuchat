import type { NextFunction, Request, Response } from "express";
import { logger } from "../lib/logger.js";
import { correlationIdFrom, requestContext } from "../lib/request-context.js";

// One log line when a request ends (week 4 day 4, lesson 4.1): the method, the route, the
// status, the time and the user, with the correlation ID. The level follows the status:
// 5xx = error (our fault), 4xx = warn (the client's fault), others = info.
//
// The correlation ID goes back in the X-Correlation-Id header. A user who reports a problem
// gives us that ID, and one search finds every log line of that request.
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const correlationId = correlationIdFrom(req.headers["x-correlation-id"]);
  res.setHeader("X-Correlation-Id", correlationId);
  const started = process.hrtime.bigint();
  const context = { correlationId } as { correlationId: string; userId?: string };

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    const line = {
      event: "http:response",
      correlationId,
      method: req.method,
      // The path WITHOUT the query string: a search text can hold personal data.
      path: req.originalUrl.split("?")[0],
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 10) / 10,
      userId: req.user?.id,
    };
    if (res.statusCode >= 500) logger.error(line, "Request failed");
    else if (res.statusCode >= 400) logger.warn(line, "Request client error");
    else logger.info(line, "Request completed");
  });

  // Everything after this line (the routes, the services, the listeners) runs in the context.
  requestContext.run(context, () => {
    logger.debug({ event: "http:request", method: req.method, path: req.path, ip: req.ip }, "Request received");
    next();
  });
}
