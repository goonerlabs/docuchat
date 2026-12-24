import "dotenv/config";
import { z } from "zod";

// Each environment variable that the application needs.
// process.env values are always strings and can be missing, so we check them at the start.
const envSchema = z
  .object({
    // Server
    // The SAFE default: with "development", /admin/queues and /metrics are open to everyone. A server
    // that forgets this variable must be closed, not open. The .env file sets "development" on a PC.
    NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
    PORT: z.coerce.number().int().positive().default(3000),

    // Database
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

    // Authentication: two different secrets (lesson 3.1).
    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
    // Zero-downtime rotation (week 4 day 3): put the OLD access secret here for 15 minutes after a
    // change. Tokens signed with it still work until they expire; new tokens use the new secret.
    JWT_ACCESS_SECRET_PREVIOUS: z.string().min(32).optional(),
    JWT_EXPIRES_IN: z.string().default("15m"),
    REFRESH_TOKEN_EXPIRES_IN: z.string().default("7d"),

    // Redis: the store of the job queues (week 2 day 3).
    REDIS_URL: z.string().default("redis://127.0.0.1:6389"),
    // Each queue name starts with this prefix. Tests use their own prefix, so they never touch dev jobs.
    QUEUE_PREFIX: z.string().default("docuchat"),
    // The first retry waits this long; each next retry waits 2x longer (exponential backoff).
    QUEUE_BACKOFF_MS: z.coerce.number().int().positive().default(2000),
    // "true": the API process also runs the workers (simple, for development).
    // "false": run them as a separate process with "npm run worker" (production).
    RUN_WORKERS_IN_API: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    // Each cache and rate-limit key starts with this prefix (week 4). The BullMQ keys start with
    // QUEUE_PREFIX + ":", so this prefix has its own sub-space ("app:"): a pattern delete of the
    // cache ("docuchat:app:*") never touches a queue.
    REDIS_KEY_PREFIX: z.string().default("docuchat:app:"),

    // Rate limiting (week 4 day 2). "false" only for tests that send many requests.
    RATE_LIMIT_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    // The number of proxies (load balancer, nginx) in front of the API. 0 = none.
    // With a proxy and 0, req.ip is the proxy's IP, and ALL users share one rate-limit counter.
    // A number too high lets a client forge X-Forwarded-For and get a new counter each time.
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    // GET /metrics (week 4 day 4): with a token, Prometheus must send "Authorization: Bearer <token>".
    // With no token, /metrics is open in development and test, and OFF (404) in production.
    METRICS_TOKEN: z.string().min(16, "METRICS_TOKEN must be at least 16 characters").optional(),

    // CORS (week 4 day 3): the browser origins that may call the API, separated by commas.
    // Each one is an exact origin (scheme + host + port), never "*".
    CORS_ORIGINS: z
      .string()
      .default("http://localhost:3001")
      .transform((v) => v.split(",").map((o) => o.trim()).filter(Boolean))
      .pipe(
        z.array(
          z.string().refine((o) => o !== "*" && URL.canParse(o) && new URL(o).origin === o, {
            message: "Each CORS origin must be an exact origin like https://app.example.com (no '*', no path)",
          }),
        ),
      ),

    // External APIs (week 2 day 4). OpenAI is necessary from week 4.
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_BASE_URL: z.url().default("https://api.openai.com/v1"),

    // Webhooks: the shared secret for the HMAC signature (at least 32 characters).
    WEBHOOK_SECRET: z.string().min(32, "WEBHOOK_SECRET must be at least 32 characters").optional(),
  })
  .refine((env) => env.JWT_ACCESS_SECRET !== env.JWT_REFRESH_SECRET, {
    // With the same secret, a refresh token could pass as an access token.
    message: "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different",
    path: ["JWT_REFRESH_SECRET"],
  })
  .refine((env) => env.JWT_ACCESS_SECRET_PREVIOUS !== env.JWT_REFRESH_SECRET, {
    message: "JWT_ACCESS_SECRET_PREVIOUS must not be the refresh secret",
    path: ["JWT_ACCESS_SECRET_PREVIOUS"],
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // The logger needs the config, so this one message uses console.error.
  console.error("\nInvalid environment variables:");
  console.error(z.prettifyError(parsed.error));
  process.exit(1); // Stop now. A running application with a bad config is worse than a stopped one.
}

export const config = parsed.data;
