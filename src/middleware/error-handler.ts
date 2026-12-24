import { STATUS_CODES } from "node:http";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

// The LAST middleware in app.ts. Each error from the code before it comes here.
// Express knows an error handler by its FOUR parameters: with three, Express never calls it.
//
// Note on the lesson code: it sends `code: err.isOperational ? 500 : err.code`. That is the
// wrong way round: each operational error would get the code 500. Here an operational
// error sends ITS code and message, and only a programming error gets the generic answer.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  // 1. Operational error: we made it on purpose. A "warn" log, no stack, its own status.
  if (err instanceof AppError) {
    logger.warn({ event: "http:operational-error", code: err.code, status: err.statusCode, url: req.originalUrl });
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  // 2. Errors from express.json() (body-parser). They are the client's fault, not ours.
  const parserError = err as { type?: string; status?: number };
  if (parserError?.type === "entity.parse.failed") {
    res.status(400).json({ success: false, error: { code: "INVALID_JSON", message: "Invalid JSON body" } });
    return;
  }
  if (parserError?.type === "entity.too.large") {
    res.status(413).json({ success: false, error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" } });
    return;
  }

  // 3. Other request faults that Express and body-parser find: a bad "%" in the URL, an unknown
  //    Content-Encoding. Only THEIR errors: an error of our own HTTP client also has a "status".
  const status = requestFaultStatus(err);
  if (status) {
    const message = STATUS_CODES[status] ?? "Bad Request";
    res.status(status).json({ success: false, error: { code: message.toUpperCase().replace(/[^A-Z]+/g, "_"), message } });
    return;
  }

  // 4. Programming error (a bug). The full error goes to the log at "error" level.
  //    The client gets NO detail: a stack or a SQL message can show our internals to an attacker.
  logger.error({ event: "http:unhandled-error", method: req.method, url: req.originalUrl, err });
  res.status(500).json({
    success: false,
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
  });
}

/** The 4xx status of an error from Express itself (URIError) or from http-errors ("expose": true). */
function requestFaultStatus(err: unknown): number | undefined {
  const { status, expose } = (err ?? {}) as { status?: number; expose?: boolean };
  const isRequestFault = err instanceof URIError || expose === true;
  return isRequestFault && status !== undefined && status >= 400 && status < 500 ? status : undefined;
}

// For a URL that no route knows. Mounted after all routes and before errorHandler.
export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    success: false,
    error: { code: "NOT_FOUND", message: `Route ${req.method} ${req.path} not found` },
  });
}
