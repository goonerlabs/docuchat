import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { ValidationError } from "../lib/errors.js";

// One reusable middleware for each route that takes input (week 2 day 4, lesson 4.2).
// The schema has the shape { body?, query?, params? }, so ONE pass checks all three,
// and the client gets ALL the field errors in one answer, not one at a time.
//
// Order on a route: authenticate -> requirePermission -> validate -> controller.
// When the controller runs, the input is clean and has the correct types.
export function validate(schema: ZodType) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse({ body: req.body ?? {}, query: req.query, params: req.params });

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        // ["body", "email"] -> "email". The client does not need to know how we group the input.
        field: issue.path.slice(1).join(".") || String(issue.path[0] ?? ""),
        message: issue.message,
      }));
      throw new ValidationError("Request validation failed", details);
    }

    // Write the CHECKED data back. Without this, .trim(), .toLowerCase(), .default() and
    // z.coerce have no effect: the controller would get the raw input.
    const data = result.data as { body?: unknown; query?: unknown; params?: unknown };
    if (data.body !== undefined) req.body = data.body;
    // Express 5: req.query is a getter with no setter, so "req.query = ..." throws a TypeError.
    // defineProperty puts the checked value on this request object only.
    if (data.query !== undefined) {
      Object.defineProperty(req, "query", { value: data.query, writable: true, configurable: true, enumerable: true });
    }
    if (data.params !== undefined) req.params = data.params as Request["params"];
    next();
  };
}
