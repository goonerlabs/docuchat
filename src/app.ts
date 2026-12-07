import cors from "cors";
import express from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";

// These imports run the files, and the files register the listeners on appEvents.
import "./events/auth.events.js";
import "./events/admin.events.js";
import "./events/document.events.js";
import "./events/cache.events.js";
import "./events/security.events.js";

import { createBullBoardRouter } from "./config/bull-board.js";
import { swaggerSpec } from "./config/swagger.js";
import { config } from "./lib/config.js";
import { registerQueuesForMetrics } from "./lib/metrics.js";
import { attachFingerprint } from "./middleware/abuse.js";
import { authenticate } from "./middleware/authenticate.js";
import { noStore, privateRevalidate } from "./middleware/cache-control.js";
import { requirePermission } from "./middleware/authorize.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { metricsMiddleware } from "./middleware/metrics.js";
import { requestLogger } from "./middleware/request-logger.js";
import { getDeadLetterQueue } from "./queues/dead-letter.queue.js";
import { getDocumentQueue } from "./queues/document.queue.js";
import { getWebhookQueue } from "./queues/webhook.queue.js";
import { adminRoutes } from "./routes/admin.routes.js";
import { authRoutes } from "./routes/auth.routes.js";
import { conversationRoutes } from "./routes/conversation.routes.js";
import { documentRoutes } from "./routes/document.routes.js";
import { healthRoutes } from "./routes/health.routes.js";
import { userRoutes } from "./routes/user.routes.js";
import { webhookRoutes } from "./routes/webhook.routes.js";

const app = express();

// req.ip is the key of the IP rate limits. Behind N proxies, Express must read X-Forwarded-For.
app.set("trust proxy", config.TRUST_PROXY);

// === OBSERVABILITY FIRST (week 4 day 4): each answer, even a refused one, has a correlation ID,
// a log line and a metric. ===
app.use(requestLogger);
app.use(metricsMiddleware);
// The queue gauges read the job counts from Redis when Prometheus reads /metrics.
registerQueuesForMetrics(() => [getDocumentQueue(), getWebhookQueue(), getDeadLetterQueue()]);

// === SECURITY HEADERS (week 4 day 3) ===
// The API answers JSON only, so its Content Security Policy allows NOTHING: no script, no style,
// no frame. If an attacker gets HTML into an answer, the browser still runs nothing from it.
const apiHelmet = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
  },
});
// The two HTML pages (Swagger UI, Bull Board) need their own scripts, styles and images: the
// Helmet default policy (script-src 'self', no inline script). The lesson adds 'unsafe-inline'
// for scripts; swagger-ui-express loads its init script as a file, so it does not need it.
const pageHelmet = helmet();
const isHtmlPage = (path: string) => path.startsWith("/api-docs/") || path === "/api-docs" || path.startsWith("/admin/queues");
app.use((req, res, next) => (isHtmlPage(req.path) ? pageHelmet : apiHelmet)(req, res, next));

// === CORS: only our frontend origins may call the API from a browser ===
// A list, not a function that throws: an unknown origin gets NO Access-Control-Allow-Origin
// header (the browser blocks the answer), not a 500. (The lesson passes an Error to the callback.)
app.use(
  cors({
    origin: config.CORS_ORIGINS,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Correlation-Id"],
    // Without this list, browser code cannot READ these headers (only the "simple" ones).
    exposedHeaders: [
      "RateLimit-Limit",
      "RateLimit-Remaining",
      "RateLimit-Reset",
      "Retry-After",
      "Location",
      "ETag",
      "X-Correlation-Id",
    ],
    // false: the tokens go in the Authorization header, not in cookies. "credentials: true" is only
    // for cookies; it would let a page send our cookies cross-origin if we add some later.
    credentials: false,
    maxAge: 86_400, // the browser keeps the preflight answer (Chrome uses at most 2 hours)
  }),
);

app.use(attachFingerprint); // a hash of the IP and some headers, for the abuse logs

// === WEBHOOKS: RAW body, BEFORE express.json() ===
// The signature is over the original bytes. express.json() would parse them and lose them.
// (The lesson mounts the signature check BEFORE express.raw(): then there is no raw body to check.)
app.use("/webhooks", express.raw({ type: "application/json", limit: "1mb" }), webhookRoutes);

// === JSON for all other routes ===
// 1.5 MB: a document body can be up to 1 000 000 characters of text.
app.use(express.json({ limit: "1.5mb" }));

// === HEALTH CHECK (public, not versioned) ===
app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), environment: config.NODE_ENV });
});

// Liveness, readiness (database + Redis) and the Prometheus metrics. No authentication.
app.use(healthRoutes);

// === API DOCUMENTATION ===
app.get("/api-docs.json", (_req, res) => {
  res.json(swaggerSpec); // the raw spec, for code generators and Postman
});
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// === QUEUE DASHBOARD ===
// Development: open, for easy debugging. Other environments: admins only.
if (config.NODE_ENV === "development") {
  app.use("/admin/queues", createBullBoardRouter("/admin/queues"));
} else if (config.NODE_ENV === "production") {
  app.use("/admin/queues", authenticate, requirePermission("roles:manage"), createBullBoardRouter("/admin/queues"));
}

// === API v1 ===
// A breaking change later goes to /api/v2, and v1 stays for the old clients until its sunset date.
// Cache-Control: the auth answers hold tokens (no-store); each other answer is private and is
// revalidated with its ETag (see middleware/cache-control.ts).
app.use("/api/v1/auth", noStore, authRoutes);
app.use("/api/v1/users", privateRevalidate, userRoutes);
app.use("/api/v1/admin", privateRevalidate, adminRoutes);
app.use("/api/v1/documents", privateRevalidate, documentRoutes);
app.use("/api/v1/conversations", privateRevalidate, conversationRoutes);

// === 404 for an unknown route, then the ERROR HANDLER (must be the LAST middleware) ===
app.use(notFoundHandler);
app.use(errorHandler);

export { app };
