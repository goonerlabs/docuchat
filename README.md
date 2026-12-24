# DocuChat

DocuChat is the capstone project of the Mastering Backend **AI Engineering bootcamp** (cohort 3).
At the end of the bootcamp, a user uploads documents and asks questions about them (RAG, an agent, an MCP server).

This repository grows week by week. Each week builds on the last one.

## Progress

| Week | Lesson | Contents | Status |
|---|---|---|---|
| 1 | Introduction to AI engineering | Concepts only (LLMs, tokens, context, sampling) | No code |
| 2, day 1 | Project architecture and setup | Layered architecture, Express, config with Zod, Pino logs | Done |
| 2, day 2 | Database layer and migrations | PostgreSQL, Prisma, User model, repository, migrations | Done |
| 2, day 3 | Authentication, authorization, events | JWT access and refresh tokens, bcrypt, middleware, EventEmitter | Done |
| 2, day 4 | API validation and documentation | REST routes under `/api/v1`, the response envelope, one `validate` middleware for body + query + params, Swagger at `/api-docs` | Done |
| 2, day 5 | Error handling and testing | `AppError` classes (operational vs programming errors), the global error handler, unit tests with mocks, Supertest integration tests, GitHub Actions CI | Done |
| 3, day 1 | RBAC | Roles, permissions, join tables, `requirePermission`, 404 for another user's data, admin role endpoints with an audit log | Done |
| 3, day 2 | Multi-entity business logic | Aggregates, documents and conversations, pagination + filters + search + sort, transactions, soft delete, audit events | Done |
| 3, day 3 | Queue architecture | Redis + BullMQ, the document worker, exponential backoff, idempotent jobs, a dead letter queue, progress, Bull Board | Done |
| 3, day 4 | External API integration | Axios client per service, timeouts, interceptors, retry with Retry-After, circuit breaker (opossum), signed webhooks, idempotency, rate-limit headers | Done |
| 4, day 1 | Caching strategies | Redis cache-aside with stampede locks and versions, permissions / document / conversation-list caches, invalidation (awaited, in the repository, and by event), ETag + Cache-Control | Done |
| 4, day 2 | Rate limiting and protection | Redis sliding-window limiter (Lua), tier limits, auth / API / upload / chat limiters, RateLimit-* + Retry-After, IPv6 /64 keys, fingerprint, scraping and login-failure detection | Done |
| 4, day 3 | Security hardening | HTML stripped from titles and names (xss, in the Zod schemas), prompt-injection flags, strict CSP for the API, CORS allow-list, secret scrubbing in logs, zero-downtime JWT secret rotation | Done |
| 4, day 4 | Observability | Correlation IDs (AsyncLocalStorage) in each log line and each queue job, one log line per request, Prometheus metrics (HTTP, cache, rate limits, queues, documents), liveness and readiness checks | Done |
| 5 and later | RAG, agents | | Not started |

## The architecture

Layered architecture: four layers, and each layer calls only the layer below it.

```
HTTP request
   │
   ▼
routes/         Layer 1  Connects a URL and a method to a controller. No logic.
   │
   ▼
controllers/    Layer 2  The only layer that knows HTTP (req, res, status codes).
   │
   ▼
services/       Layer 3  Business logic. Plain data in, plain data out. No req, no Prisma.
   │
   ▼
repositories/   Layer 4  The only layer that talks to the database.
```

The services are organised by **aggregate** (week 3, day 2): the document service owns the chunks,
the conversation service owns the messages. There is no `ChunkService` and no `MessageService`.

| Folder | Contents |
|---|---|
| `src/routes/` | `auth`, `user`, `admin`, `document`, `conversation`, `webhook`, `health` (each with its `@openapi` comments) |
| `src/controllers/` | One per route file. They read `req`, call a service, and answer with the envelope |
| `src/services/` | `auth`, `user`, `rbac`, `document`, `conversation`, `webhook`, `health` |
| `src/repositories/` | `user`, `refresh-token`, `usage-log`, `conversation`, `document`, `rbac`, `webhook-event`, `health` |
| `src/middleware/` | `authenticate`, `authorize` (`requirePermission`), `validate`, `error-handler`, `verify-webhook`, `cache-control`, `rate-limit`, `abuse`, `request-logger`, `metrics` |
| `src/queues/` | The Redis connection, the document / webhook / dead-letter / embedding queues, the workers |
| `src/lib/` | `config`, `logger`, `prisma`, `tokens`, `password`, `events`, `errors`, `http-response`, `rbac-definition`, `chunker`, `cache`, `rate-limiter`, `sanitize`, `prompt-guard`, `scrub`, `request-context`, `metrics` |
| `src/lib/http/` | `client` (Axios factory + interceptors), `retry`, `breaker` (opossum), `openai.client` |
| `src/config/` | `swagger` (the OpenAPI spec from the comments), `bull-board` (the queue dashboard) |
| `src/events/` | `auth`, `admin`, `document` listeners (audit logs), `cache` (invalidation), `security` (login failures, suspicious activity) |
| `src/schemas/` | Zod schemas, each `{ body?, query?, params? }` |
| `src/server.ts` / `src/worker.ts` | The API process / the worker process |
| `prisma/` | `schema.prisma`, the migrations, `seed.ts` (roles, permissions, optional admin) |
| `tests/` | Unit tests (`tests/unit`, mocks) and integration tests (Supertest, a real database and Redis) |
| `.github/workflows/ci.yml` | CI: typecheck, tests with coverage, build, on each push and pull request |

## How to run it

You need Node.js 22 or later, and Docker (for PostgreSQL and Redis).

```bash
npm install                 # also runs "prisma generate"
cp .env.example .env        # then put the secrets in .env (see below)
npm run db:up               # starts PostgreSQL 18 (port 5442) and Redis 7 (port 6389) in Docker
npm run db:deploy           # applies the migrations
npm run db:seed             # makes the roles and permissions (and an admin, if set in .env)
npm run dev                 # starts the API on http://localhost:3000, with the workers inside it
```

Then open:

- `http://localhost:3000/api-docs`: the Swagger UI (`/api-docs.json` = the raw OpenAPI spec)
- `http://localhost:3000/admin/queues`: Bull Board, the queue dashboard (open in development only)

In production, set `NODE_ENV=production` (this is also the default), so that Bull Board needs an admin and
`/metrics` needs its token. Set `RUN_WORKERS_IN_API=false` and run the workers as their own process:
`npm run build`, then `npm start` (the API) and `npm run start:worker` (the workers).

Make each JWT secret with this command. The two secrets must be different.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

If a variable in `.env` is missing or wrong, the application stops at the start and says which one.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Runs the tests against the database `docuchat_test` and Redis database 1 |
| `npm run test:coverage` | The same, with a coverage report in `coverage/` |
| `npm run worker` | Runs only the queue workers (development) |
| `npm run typecheck` | Checks the types |
| `npm run db:migrate -- --name add_something` | Makes and applies a new migration after a schema change |
| `npm run db:studio` | Opens Prisma Studio in the browser |
| `npm run db:seed` | Makes the roles and permissions; an admin user from `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` |

## The API

Every answer has the same envelope:

```json
{ "success": true, "data": { }, "meta": { "page": 1, "limit": 20, "total": 45, "totalPages": 3 } }
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed",
  "details": [ { "field": "email", "message": "Must be a valid email" } ] } }
```

| Method | Path | Permission | What it does |
|---|---|---|---|
| GET | `/health` | Public | `{ status, timestamp, environment }` |
| GET | `/health/live` | Public | Liveness: `{ status, timestamp, uptimeSeconds }` |
| GET | `/health/ready` | Public | Readiness: the database and Redis checks; **503** if one fails |
| GET | `/metrics` | `METRICS_TOKEN` (open in development) | Prometheus metrics |
| POST | `/api/v1/auth/register` | Public | Makes a user with the role `member` |
| POST | `/api/v1/auth/login` | Public | `accessToken`, `refreshToken`, `user` |
| POST | `/api/v1/auth/refresh` | Public | Two new tokens; the old refresh token stops |
| POST | `/api/v1/auth/logout` | Public | Deletes the refresh token |
| GET | `/api/v1/users/me` | Token | The profile, the roles and the permissions |
| GET | `/api/v1/documents` | `documents:read` | A page of documents. `?page ?limit ?status ?search ?sortBy ?sortOrder` |
| POST | `/api/v1/documents` | `documents:create` | **202**: saved as `pending`, processed by the worker |
| GET | `/api/v1/documents/:id` | `documents:read` | One document (404 if it is not yours) |
| GET | `/api/v1/documents/:id/processing-status` | `documents:read` | `status`, `chunkCount`, `error`, job `progress` |
| PATCH | `/api/v1/documents/:id` | `documents:update` | Change the title |
| DELETE | `/api/v1/documents/:id` | `documents:delete` | Soft delete (admin) |
| POST | `/api/v1/documents/:id/restore` | `documents:delete` | Undo a soft delete (admin) |
| GET | `/api/v1/conversations` | `conversations:read` | A page, each with the last message and the count |
| POST | `/api/v1/conversations` | `conversations:create` | Start one, optionally about a document |
| GET | `/api/v1/conversations/:id/messages` | `conversations:read` | The messages, oldest first |
| POST | `/api/v1/conversations/:id/messages` | `conversations:create` | Send one (one transaction; the AI answer comes in week 4) |
| GET | `/api/v1/admin/users` | `users:read` | The users and their roles |
| GET | `/api/v1/admin/roles` | `roles:manage` | The roles, their permissions, their user counts |
| POST | `/api/v1/admin/users/:userId/roles` | `roles:manage` | Give a role (audit-logged) |
| DELETE | `/api/v1/admin/users/:userId/roles/:roleName` | `roles:manage` | Take a role (audit-logged; never the last admin) |
| POST | `/webhooks/example` | HMAC signature | Receive a signed event; each event ID is processed once |

### Roles

| Role | Permissions |
|---|---|
| `admin` | All 9 |
| `member` (default for a new user) | `documents:create`, `documents:read`, `documents:update`, `conversations:create`, `conversations:read` |
| `viewer` | `documents:read`, `conversations:read` |

The tier (`free`, `pro`, `enterprise`) is not a role: tier = how much (quotas), role = what (access).

Try the full flow:

```bash
# Register
curl -X POST http://localhost:3000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"Test","email":"test@example.com","password":"Test1234!"}'

# Login: returns { success, data: { accessToken, refreshToken, user } }
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"test@example.com","password":"Test1234!"}'

# A protected route
curl http://localhost:3000/api/v1/users/me -H 'Authorization: Bearer ACCESS_TOKEN'

# Upload a document (202), then poll its status until "ready"
curl -X POST http://localhost:3000/api/v1/documents -H 'Authorization: Bearer ACCESS_TOKEN' \
  -H 'Content-Type: application/json' -d '{"title":"Handbook","content":"Section 1. Leave policy ..."}'
curl http://localhost:3000/api/v1/documents/DOCUMENT_ID/processing-status -H 'Authorization: Bearer ACCESS_TOKEN'

# Refresh
curl -X POST http://localhost:3000/api/v1/auth/refresh \
  -H 'Content-Type: application/json' -d '{"refreshToken":"REFRESH_TOKEN"}'

# Logout
curl -X POST http://localhost:3000/api/v1/auth/logout \
  -H 'Content-Type: application/json' -d '{"refreshToken":"REFRESH_TOKEN"}'
```

## How authentication works

- **Two tokens.** The access token lives 15 minutes and goes with each request. The refresh token lives 7 days and has one job: to get a new access token.
- **Two secrets.** A refresh token cannot pass as an access token. The middleware also checks the `type` claim.
- **Rotation.** Each refresh deletes the old refresh token and stores a new one, in one transaction.
- **Reuse detection.** If a refresh token with a correct signature is not in the database, it was used before. All sessions of that user stop.
- **Hash, not token.** The database holds the SHA-256 hash of the refresh token.
- **Passwords.** bcrypt with 12 rounds. Login gives one message, "Invalid credentials", for an unknown email and for a wrong password.

## How events work

`auth.service` does the main work and then emits an event. The listeners in `src/events/auth.events.ts` do the side effects:

| Event | Listeners |
|---|---|
| `auth:user-registered` | A sign-up row in `UsageLog`; a "Welcome to DocuChat" conversation |
| `auth:user-logged-in` | A login row in `UsageLog` with the device |
| `auth:login-failed` | A warning in the log |
| `auth:token-refreshed`, `auth:user-logged-out` | A log line |

Each listener runs in a `try/catch` wrapper. A failed side effect never fails the registration or the login.

## How the background jobs work

1. `POST /documents` saves the document as `pending`, adds a job to the `document-processing` queue, and answers **202**.
2. The worker takes the job: `processing`, then the chunks and `ready` in one transaction.
3. A failure: retry after 2 s, then 4 s (exponential backoff). Only the last attempt sets `failed`.
   A permanent failure (the document is gone) stops at once (`UnrecoverableError`).
4. A job that failed on each attempt goes to the `dead-letter` queue. An admin reads it in Bull Board.
5. The job ID is the document ID, and the worker deletes the old chunks first: a second run makes no copies.

Webhooks use the same pattern: check the signature, record the event, queue it, answer 202.
The `webhook-processing` worker does the work and sets `processedAt` only after it succeeds.

## How the cache works (week 4, day 1)

The cache is Redis: the same server as the queues, but its own connection (`src/lib/cache.ts`).
The cache connection fails fast (1 retry, 1 s). If Redis is down, each read goes to the database.

| Data | Key | TTL | Invalidation |
|---|---|---|---|
| Permissions of a user | `permissions:{userId}` | 5 min | The rbac service awaits it after each role change |
| One document | `doc:{documentId}` | 10 min | Each write in the document repository (also the worker writes) |
| A page of the conversation list | `conv:{userId}:list:{page}:{limit}` | 2 min | The `conversation:changed` event bumps the version of all pages |
| Embeddings, RAG answers | `embed:{hash}`, `rag:{hash}` | 7 days, 1 hour | Keys and TTLs ready for week 5 |

Each key has the prefix `REDIS_KEY_PREFIX` (default `docuchat:app:`). Look at them with
`redis-cli -p 6389 --scan --pattern 'docuchat:app:*'`.

- **Cache-aside.** `cacheGetOrSet(key, ttl, fetch)` reads Redis. On a miss, it reads the database and stores the result.
- **Stampede lock.** On a miss, only one request takes the lock (`SET NX PX`) and reads the database. The others wait in steps of 50 ms. The lock is released only by its owner (a Lua compare-and-delete).
- **Versions.** Each value holds the version of its data. An invalidation deletes the key and increases the version. A slow request that read the old data before the change cannot put it back into the cache.
- **`cacheDelPattern`** uses `SCAN`, never `KEYS`, and handles the `keyPrefix` correctly.
- **HTTP.** `/api/v1/auth` answers have `Cache-Control: no-store`. The other API answers have `private, no-cache` and `Vary: Authorization`. Express makes the ETag. A GET with a matching `If-None-Match` gets `304` and no body.

## How rate limiting works (week 4, day 2)

The algorithm is a **sliding window counter** in Redis (`src/lib/rate-limiter.ts`). Each key has two
counters: this window and the previous one. The previous one counts with the part of it that is still
inside the last window: `used = previous × (window − elapsed) / window + current`.
One Lua script reads, checks and increments, so two requests at the same moment cannot both take the last place.

| Limiter | Where | Key | Free | Pro | Enterprise | Window |
|---|---|---|---|---|---|---|
| `authLimiter` | `POST /auth/login`, `POST /auth/register` | IP | 10 | 10 | 10 | 15 min |
| `apiLimiter` | Each route after `authenticate` | User | 100 | 500 | 2000 | 15 min |
| `uploadLimiter` | `POST /documents` (stacks with `apiLimiter`) | User | 5 | 50 | 500 | 1 hour |
| `chatLimiter` | `POST /conversations/:id/messages` (stacks) | User | 10 | 30 | 100 | 1 min |

- Each answer has `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds). With two limiters, the headers show the tighter one.
- A refused request gets **429**, the envelope with the code `RATE_LIMITED`, and `Retry-After` in seconds.
- An IPv6 client is counted by its /64 network: one customer usually has a full /64.
- If Redis fails, the limiter lets the request through and logs an error (fail open).
- Behind a load balancer, set `TRUST_PROXY` to the number of proxies. Otherwise each user has the IP of the proxy.
- `RATE_LIMIT_ENABLED=false` turns it off (the tests do this, except `tests/rate-limit.test.ts`).

**Abuse detection** (`src/middleware/abuse.ts`, `src/events/security.events.ts`):

- Each request gets a fingerprint (a hash of the IP and three headers). It goes into the security logs. It is not a limit key: the client controls the headers.
- `GET /documents/:id` counts the different documents of each user in 5 minutes (a Redis set). Over 50: one `security:suspicious-activity` warning.
- Each failed login increments `login-failures:{ip}` (atomic `INCR`, 15-minute window). From 5 failures: a warning. `authLimiter` stops the IP at 10 attempts.

## How the security hardening works (week 4, day 3)

**Input sanitization.** Zod checks the shape; `safeText()` (`src/lib/sanitize.ts`) also removes each HTML tag,
then checks the length. It is used for the text that people see: the user name, the document title and the
conversation title. `<script>alert('xss')</script>My Doc` is stored as `My Doc`. A title of only tags gets 400.
The document content and the chat messages are DATA: they keep `<` and `>`. The frontend shows them as text.

**Prompt injection, layer 1.** `detectPromptInjection()` (`src/lib/prompt-guard.ts`) finds the common forms
("ignore all previous instructions", "you are now", "reveal your system prompt"). A chat message that matches
is stored as written, and a `security:suspicious-activity` warning goes to the log. The AI step (week 5) sends
only the sanitized text to the model. Regular expressions are only the first layer.

**Security headers (Helmet).** The API has `Content-Security-Policy: default-src 'none'` (no script, no style,
no frame). The Swagger UI and Bull Board pages get the Helmet default policy (`script-src 'self'`).
HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options` and `Referrer-Policy` are on each answer.

**CORS.** Only the origins in `CORS_ORIGINS` (default `http://localhost:3001`) get `Access-Control-Allow-Origin`.
Methods: GET, POST, PATCH, DELETE. The preflight is cached 24 hours. The browser may read the `RateLimit-*`,
`Retry-After`, `Location` and `ETag` headers. No credentials (cookies): the tokens go in the `Authorization` header.

**Secrets.**

- `.env` is in `.gitignore`; `.env.example` has only placeholders. The config refuses a start with a missing or short secret.
- The logger removes known fields (`password`, `token`, `authorization`, `cookie`) and scrubs each error message and stack: Bearer tokens, JWTs, `sk-` keys, database passwords in URLs, `password=` values.
- A 500 answer never has a message or a stack.
- A test checks that `src/` has no API key or JWT.

**Secret rotation.**

| Secret | When | How |
|---|---|---|
| `JWT_ACCESS_SECRET` | 90 days | New secret; put the old one in `JWT_ACCESS_SECRET_PREVIOUS` for 15 minutes; then remove it. No user notices. |
| `JWT_REFRESH_SECRET` | 90 days | New secret; each refresh token stops; each user logs in again. |
| `OPENAI_API_KEY` | When it leaks | A new key in the OpenAI dashboard; revoke the old one. |
| `DATABASE_URL` | Seldom | Change the database password, then the connection string. |
| `WEBHOOK_SECRET` | With the partner | Agree a date with the provider. |

## How observability works (week 4, day 4)

**Logs (Pino).** One JSON line per log call in production, coloured text in development.
The request logger (`src/middleware/request-logger.ts`) writes one line when each request ends:
method, path (no query string), status, duration and user. The level follows the status:
5xx = `error`, 4xx = `warn`, other = `info`.

**Correlation IDs.** Each request gets an ID. A client may send its own short ID in `X-Correlation-Id`;
the API sends the ID back in the same header. The ID lives in an `AsyncLocalStorage` context, and the
logger adds it (and the user ID) to EACH line: in the services, the repositories and the event listeners.
The upload puts the ID into the queue job, and the worker runs the job in the same context.
One search for the ID gives the request AND its background job.

**Metrics (prom-client).** `GET /metrics` gives the Prometheus text format.

| Metric | Type | Labels |
|---|---|---|
| `docuchat_http_requests_total` | Counter | `method`, `route`, `status_code` |
| `docuchat_http_request_duration_seconds` | Histogram | `method`, `route` |
| `docuchat_cache_operations_total` | Counter | `operation`, `result` (hit, miss, error) |
| `docuchat_rate_limit_rejections_total` | Counter | `limiter` |
| `docuchat_documents_processed_total` | Counter | `status` (success, failed) |
| `docuchat_queue_jobs` | Gauge (read from Redis at each scrape) | `queue`, `state` |
| `docuchat_process_*`, `docuchat_nodejs_*` | Default Node.js metrics | |

The `route` label is the path with each ID replaced by `:id`. A request that matched no route gets `unmatched`.
So the number of series stays small. `docuchat_documents_processed_total` counts in the process that runs
the worker. With `RUN_WORKERS_IN_API=false`, the job counts in `docuchat_queue_jobs` still come from Redis.

**Health checks.** `/health/live` checks nothing outside the process: a restart cannot repair a database.
`/health/ready` checks the database (`SELECT 1`) and Redis (`PING`) in parallel, each with a 2-second timeout.
If one fails, the answer is 503 and the load balancer sends the traffic to another instance.
The error details go to the log, not into the answer.

## Where this project differs from the lesson notes

| Lesson notes | This project | Why |
|---|---|---|
| `provider = "prisma-client-js"`, the URL in `schema.prisma` | Prisma 7: `prisma-client`, the URL in `prisma.config.ts`, the `pg` driver adapter | Prisma 7 changed the setup |
| SQLite in the checklist, PostgreSQL in the code | PostgreSQL in Docker | One database from development to production; week 4 needs pgvector |
| `JWT_SECRET` (day 1), then two secrets (day 3) | `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, checked to be different | Day 3 replaces day 1 |
| The service calls Prisma | The service calls a repository | The day 1 layer rule: only repositories talk to the database |
| The token `role` holds the tier | The token holds `role` and `tier` | Role = what you may do. Tier = the plan you pay for |
| `console.error` in the listeners | The Pino logger | Day 1: structured logs, not `console.log` |
| Routes under `/api/auth` | `/api/v1/auth` | The day 1 app uses `/api/v1` |
| No random ID in the refresh token | A `jti` claim | Two logins in the same second gave the same token and broke the unique rule |
| Register takes `email`, `password` | Also `name` | The `User` model needs a name |
| `validate()` writes `req.query = …` | `Object.defineProperty` on the request | In Express 5, `req.query` is a getter; the assignment throws a `TypeError` |
| IDs checked with `.uuid()` | `.cuid()` | Our Prisma IDs are CUIDs |
| Error handler: `code: err.isOperational ? 500 : err.code` | The operational error sends its own code | The lesson line is the wrong way round |
| Unit tests mock Prisma | They mock the repositories | The service never imports Prisma (layer rule) |
| CI on SQLite | CI on PostgreSQL + Redis services | The same database as production; `mode: insensitive` and JSON need PostgreSQL |
| `role` string on the user and in the JWT | Roles in the database only; the JWT has none | A revoked role stops at once, not when the token expires |
| `getUserPermissions` loops `ur.permissions` | `ur.role.permissions` | The lesson loop reads a field that does not exist |
| `requirePermission('admin:documents:delete', 'documents:delete')` | `requirePermission('documents:delete')` | ALL listed permissions are needed, and the first one does not exist |
| Search sets `where.title`, then `where.description` | `OR` over title and filename | The second line adds an AND; `Document` has no description |
| `sendMessage` checks a document with an undefined variable and `new Error` | `findOwned` + a 422 `UnprocessableError` | A missing document is a business rule, not a 500 |
| Webhook: `verifyWebhookSignature` before `express.raw()` | `express.raw()` first, then the check | The check needs the raw bytes |
| Webhook: answer 202, then do the work in the request | Answer 202, then a **queue** does the work | After a 2xx the provider never sends again: a failure in the request loses the event |
| Webhook receipt with `findUnique` + `upsert` | `INSERT … ON CONFLICT DO NOTHING` | Two deliveries at the same moment broke the upsert (a test found it) |
| `parseInt(Retry-After)` | Seconds OR an HTTP date, capped at 60 s | A date gives `NaN`, and `setTimeout(NaN)` waits 0 ms |
| The breaker counts every error | `errorFilter`: a 4xx does not count | A bad request from us is not an outage of the other service |
| Upload: queue error leaves the document `pending` | The document goes `failed`, the API answers 503 | Nothing stays `pending` for ever when Redis is down |
| Cache `keyPrefix: 'docuchat:'` | `docuchat:app:` | The BullMQ keys also start with `docuchat:`; a pattern delete of the cache must not touch them |
| `cacheDelPattern`: SCAN with the bare pattern, then `del(key)` | The prefix is added to the pattern and removed before `DEL` | ioredis does not prefix a SCAN pattern, and it prefixes `DEL` again: the lesson code deletes nothing |
| Stampede lock: `del(lockKey)` at the end | Delete only if the lock still has our token | After a slow fetch the lock can belong to another request |
| Stampede: wait 100 ms once, then everyone reads the database | Wait up to 1 s in steps of 50 ms | One wait is shorter than a slow query, so the stampede still happens |
| Cache-aside with no version | Each value carries the version of its data | A read that started before an invalidation could write stale permissions back for 5 minutes |
| Permissions invalidated by an event listener | The rbac service awaits the invalidation | A listener runs after the answer and hides its errors; a revoked role must stop at once |
| `doc:deleted` listener clears the document | Each write in the document repository clears it | The worker changes the status too; only the repository sees every write |
| Own `conditionalGet` middleware with `===` | The ETag and `304` of Express | Express already does it, and it handles a list of ETags and weak ETags |
| express-rate-limit + rate-limit-redis, "sliding window by default" | Our own sliding window counter in one Lua script | express-rate-limit counts a FIXED window; the lesson teaches the sliding one |
| `app.use('/api/v1', apiLimiter)` before the routes | `apiLimiter` after `authenticate` in each router | Before `authenticate`, `req.user` is empty: every user is counted by IP and gets the free limit |
| `req.ip` as the key | The IP, or the /64 network for IPv6; `trust proxy` from `TRUST_PROXY` | An IPv6 client changes its address for each request; behind a proxy all users share one IP |
| Abuse tracker at app level, reads `req.params.id` | On `GET /documents/:id`, after `validate` | At app level `req.params` is still empty: the tracker never counts |
| `EXPIRE` on each access | `EXPIRE … NX` in one `MULTI` | `EXPIRE` on each access moves the window, so the set never expires for an active user |
| A warning on each access over 50 | One signal when the count goes over the limit | One event, not hundreds of log lines |
| Login failures keyed by `deviceInfo` | Keyed by the IP | `deviceInfo` is the User-Agent: an attacker changes it, and many real users share it |
| `INCR` then `EXPIRE` as two calls | One `MULTI` with `EXPIRE … NX` | If the process stops between them, the key never expires |
| `sanitizeInput` middleware on all of body, query and params | `safeText()` in the Zod schema of each text field that people see | The lesson assigns `req.query` (a `TypeError` in Express 5), and it changes passwords, document content and tokens that contain `<` |
| Sanitize, then validate | `safeText`: clean, THEN check the length | A title of only tags must fail "min 1", not be stored empty |
| Prompt patterns with the `g` flag and `.test()` | No `g` flag | A global regex keeps `lastIndex`: the next call on a new string can miss |
| CORS `callback(new Error(...))` for a bad origin | A list of origins: no allow header | The Error goes to the error handler: a 500 for each request from that origin |
| CORS `credentials: true` "for JWT auth" | `credentials: false` | We send the JWT in a header, not a cookie; `credentials` is only for cookies |
| No `exposedHeaders` | The `RateLimit-*`, `Retry-After`, `Location` and `ETag` headers are exposed | Without it, browser code cannot read them |
| Swagger CSP with `'unsafe-inline'` scripts | The Helmet default (`script-src 'self'`) | swagger-ui-express loads its script as a file |
| OpenAI key pattern `sk-[A-Za-z0-9]{20,}` | `sk-[A-Za-z0-9_-]{20,}` | Project keys (`sk-proj-…`) have `-` and `_` |
| Winston | Pino (since week 2) | The same features (JSON, levels, redaction), and Pino is faster |
| `correlationId` passed as a parameter into each service | `AsyncLocalStorage` + a Pino `mixin` | The services stay free of HTTP data, and no function can forget to pass the ID |
| Any `X-Correlation-Id` from the client is used | Only a short, plain ID (`[A-Za-z0-9._:-]`, 64 max) | A client must not write long or broken text into our logs |
| Path normalization with a UUID regex, `req.route` read at the start | IDs replaced at `finish`; `unmatched` for no route | Our IDs are CUIDs (the UUID regex never matches), and `req.route` is not known at the start |
| The global prom-client registry | Our own `Registry` | Only our metrics, and no "already registered" error in tests |
| A gauge changed by the worker | A gauge that reads the job counts from Redis at each scrape | Correct also when the worker is another process |
| `/metrics` open | A token, or off in production | The metrics show the routes, the traffic and the error rates |
| Readiness returns `error.message` | Only `ok`/`error` and the latency; the details go to the log | A message can show hosts and connection strings |
| No timeout on a check | 2 s per check, checks in parallel | A hung database must not hang the probe |

The answers to the defense questions are in [docs/DEFENSE.md](docs/DEFENSE.md).
