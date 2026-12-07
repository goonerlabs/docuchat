import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

// The context of ONE request or ONE job (week 4 day 4): its correlation ID and its user.
//
// AsyncLocalStorage keeps a value for each async call chain. The request logger starts the
// chain; each function that runs for this request (service, repository, event listener, a log
// call) can read the context, with no extra parameter. The logger adds it to EACH log line.
// (The lesson passes correlationId as a parameter into each service: then the services carry
// an HTTP concern, and each new function must remember to pass it on.)
export type RequestContext = { correlationId: string; userId?: string };

export const requestContext = new AsyncLocalStorage<RequestContext>();

export function getCorrelationId(): string | undefined {
  return requestContext.getStore()?.correlationId;
}

/** Run work (a queue job, a script) with a correlation ID, so each of its log lines has it. */
export function runWithContext<T>(context: RequestContext, work: () => T): T {
  return requestContext.run(context, work);
}

// A client can send its own ID (X-Correlation-Id) to follow a request across services.
// We accept it only if it is short and plain. Anything else gets a new UUID: a header with a
// newline or 10 KB of text must not go into our logs (log injection).
const SAFE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

export function correlationIdFrom(header: unknown): string {
  return typeof header === "string" && SAFE_ID.test(header) ? header : randomUUID();
}
