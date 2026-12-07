import pino from "pino";
import { config } from "./config.js";
import { requestContext } from "./request-context.js";
import { scrubSecrets } from "./scrub.js";

// Each "err" in a log line goes through this: the message and the stack lose any secret
// (a token, an API key, a database password in a connection string). Week 4 day 3.
export function errSerializer(err: unknown) {
  if (typeof err === "string") return scrubSecrets(err);
  const out = pino.stdSerializers.err(err as Error) as unknown as Record<string, unknown>;
  if (!out || typeof out !== "object") return out;
  for (const field of ["message", "stack"]) {
    if (typeof out[field] === "string") out[field] = scrubSecrets(out[field] as string);
  }
  return out;
}

const level =
  config.NODE_ENV === "production" ? "info" : config.NODE_ENV === "test" ? "silent" : "debug";

export const logger = pino({
  level,
  // A secret must never be in a log line. These paths are removed if they appear.
  redact: {
    paths: [
      "password",
      "passwordHash",
      "refreshToken",
      "accessToken",
      "token",
      "*.password",
      "*.passwordHash",
      "*.refreshToken",
      "*.accessToken",
      "*.token",
      "req.headers.authorization",
      "req.headers.cookie",
      "headers.authorization",
      "headers.cookie",
    ],
    censor: "[redacted]",
  },
  serializers: { err: errSerializer },
  // Each line written while a request (or a job) runs gets its correlation ID and its user,
  // with no change to the code that logs (week 4 day 4). One search by the ID gives the full story.
  mixin() {
    const ctx = requestContext.getStore();
    return ctx ? { correlationId: ctx.correlationId, ...(ctx.userId ? { userId: ctx.userId } : {}) } : {};
  },
  // Development: coloured text for people. Production: one JSON object for each line, for tools.
  transport:
    config.NODE_ENV === "development"
      ? {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname" },
        }
      : undefined,
});
