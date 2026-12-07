# Defense notes

Short answers to the defense questions of each lesson, in my own words.

## Week 2, day 1: architecture and setup

**The architecture in one sentence.** A request goes down through four layers: the route finds the controller, the controller translates HTTP, the service makes the decisions, and the repository talks to the database.

**A Prisma query in a controller: what is the problem?** The controller then knows HTTP and the database. A change to one query means a search through all controllers. With a repository, I change one function in one file.

**Why does the service not get `req`?** With `req`, the service depends on Express. I could not call it from a test, a background job or a CLI without a false request. Plain data in, plain data out works from each of them.

**When is clean architecture better?** A large application that lives for years, with a team of 10 or more, where the framework or the database can change. The interfaces at each boundary then pay for themselves. For one developer and six weeks they only slow the work.

**Why `process.exit(1)` and not a warning?** Example: `DATABASE_URL` is missing. With a warning, the server starts, `/health` says "ok", and the first user gets an error 30 seconds later. A stop at the start shows the problem at once, to the developer and not to a user.

**What does `z.coerce.number()` do?** `process.env.PORT` is the string `"3000"`. `coerce` changes it to the number `3000` and refuses a value that is not a number. Without it, the config type is a string and each use needs `parseInt`.

**When does `OPENAI_API_KEY` become required?** In week 4, with the first LLM call. If I forget, the application starts without the key and fails at the first chat request of a user.

**Pino, not `console.log`: three differences.** JSON lines that tools can search. Levels, so production can drop `debug`. Asynchronous writes that do not block the event loop.

**Why not `pino-pretty` in production?** It runs in a worker thread, formats each line and adds colour codes. That costs CPU, and log tools cannot read coloured text. They read JSON.

**The error handler before the routes?** Express runs middleware in the order of `app.use`. An error goes to the next error handler after the point where it happened. A handler before the routes is never reached.

**What is `/health` for?** A load balancer, the deploy script and an uptime monitor call it to know if the instance can take traffic. In week 3 it gets a database check (`SELECT 1`) and a Redis check.

**Why `app.ts` and `server.ts`?** A test imports `app` and sends requests with Supertest. No port opens, so tests do not fight for a port.

## Week 2, day 2: database

**Normalization in one sentence.** Each fact is in one place. Example: if `Document` also held the user's email, a change of email would need an update in each document, and one missed row gives two emails for one user.

**Why `cuid()` and not auto-increment?** An ID like 1547 tells an attacker the number of rows and the next ID. A cuid is unique with no central counter. Auto-increment is fine for an internal table that nobody sees, where a small key and insert order help.

**`deletedAt`, not `isDeleted`.** The time says when the row was deleted, which helps an audit and a clean-up job. The filter: `WHERE "deletedAt" IS NULL`.

**SQL injection.** The input `' OR '1'='1` closes the string and adds a condition that is always true, so the query returns each user. Prisma sends `SELECT ... WHERE "email" = $1` and the value apart from it. The database never reads the value as SQL. `$queryRaw` with string concatenation loses this protection. The test `user-repository.test.ts` proves the safe behaviour.

**Why is `findByEmail` in the repository?** The service says what it needs; the repository knows how to get it. With Prisma in the services, a change of ORM touches each service.

**The N+1 problem.** 20 documents, then one query for the chunks of each document: 1 + 20 = 21 queries. `findMany({ include: { chunks: true } })` gets all of it in one step.

**The pool is full.** With 5 connections and 10 requests, 5 run and 5 wait. A request that waits longer than `pool_timeout` (10 s) fails with a timeout error.

**A required column on a table with 1,000 rows.** The old rows have no value, so the migration fails. Step 1: add the column as optional or with a default, and fill the old rows. Step 2: a second migration makes it required.

**What does a teammate run?** `npx prisma migrate dev` (or `migrate deploy`). Without it, their database does not have the new tables and the code fails at the first query.

**One PrismaClient.** One client = one pool. Two clients = two pools, and the total can go over the connection limit of the database.

**The database is down at the start.** Prisma connects at the first query, not at the start, so the application starts and the first query fails. In week 3, `/health` checks the database, so the instance gets no traffic while the database is down.

**Query logs.** In development I want to see the SQL. In production, each request writes several lines: more disk, more cost, and the real problems are harder to find.

## Week 2, day 3: authentication and events

**Why two tokens?** A JWT cannot be revoked. A short access token limits the damage of a stolen one to 15 minutes. The refresh token is in the database, so I can revoke it.

**Why 15 minutes and 7 days?** 15 minutes is the worst-case window for a stolen access token. 7 days is how long a user stays logged in without a password. Shorter is safer; longer is more comfortable.

**Why a hash of the refresh token?** A copy of the database then holds no usable token. SHA-256 is sufficient here because the token is long and random; bcrypt is for short passwords that a person chooses.

**Why bcrypt and not SHA-256 for passwords?** SHA-256 is fast: billions of tries a second on a GPU. bcrypt is slow on purpose and has a salt, so the same password gives a different hash for each user.

**Timing attack.** A normal string comparison stops at the first wrong character, so the response time leaks how much was correct. `bcrypt.compare` takes the same time. Login also runs a compare against a dummy hash for an unknown email, so the two cases take the same time.

**The same error for wrong email and wrong password.** Two messages tell an attacker which emails have an account.

**Why events?** `register()` does one thing. A failed side effect does not fail the registration. A new side effect is a new listener, with no change to `register()`. The user does not wait.

**A listener throws.** For an async listener, the rejected promise is unhandled and can stop the process. Each listener here runs in the `safeListener` wrapper, which catches the error and logs it.

**Events or a queue?** An event: under a second, and it is acceptable if it fails. A queue (BullMQ): slow work, or work that must retry, like a 100-page PDF or embeddings.

## Week 2, day 4: API design, validation and documentation

**Why plural nouns (`/documents`)?** The URL names the collection; the HTTP method names the action. `/documents/:id` is one item of that collection. A client can guess each route without the docs.

**Why PATCH and not PUT?** PATCH changes only the fields that I send. PUT replaces the whole resource, so a client that forgets one field deletes it.

**400 or 422?** 400 = the request is broken (bad JSON, a missing field, a bad ID). 422 = the JSON is correct, but a business rule says no (a conversation about a document that does not exist, a role that does not exist).

**Why validate in a middleware, not in the controller?** One place, the same for each route, and it runs before any business code. When the controller runs, the input is clean, so the controller has no checks.

**Why `z.coerce.number()` for query values?** A query value is always a string: `?page=2` gives `"2"`. `z.number()` refuses `"2"`. Coerce changes it to `2` first.

**Why write the validated data back to `req`?** `.trim()`, `.toLowerCase()`, `.default()` and coerce make NEW values. Without the write-back, the controller gets the raw input and the transforms do nothing. (Express 5 trap: `req.query` has no setter, so I use `Object.defineProperty`.)

**Why URL versioning?** I can see the version in the browser, in curl and in the logs. A breaking change goes to `/api/v2`, and v1 stays for the old clients until a sunset date (headers `Deprecation` and `Sunset`, then 410 Gone).

**Zod and Swagger out of sync?** Then the docs lie. `tests/docs.test.ts` fails when a route has no documented path. The full repair is to generate OpenAPI from Zod (`zod-to-openapi`).

## Week 2, day 5: error handling and testing

**Operational vs programming error.** Operational = expected and handled (wrong password, not found, rate limit): it has a status and a code, a `warn` log, and its message goes to the client. Programming = a bug (TypeError, a bad query): an `error` log with the stack, and the client gets only "An unexpected error occurred".

**Why four parameters in the error handler?** Express knows an error handler only by its four parameters `(err, req, res, next)`. With three, Express treats it as a normal middleware and never sends errors to it.

**Why a generic 500 message?** The real message can show table names, file paths or SQL. That helps an attacker and does not help the user.

**Why mock the database in unit tests?** A unit test checks the LOGIC. With a mock, a red test means the logic is wrong, not that the database is down. It also runs in milliseconds.

**Why low bcrypt rounds in tests?** bcrypt is slow on purpose. Hundreds of hashes at 12 rounds make the suite take minutes. (My integration tests register through the real route, so they use the app's 12 rounds. The full suite takes about 70 seconds on this small server; a TEST-only round count is a good next step.)

**Why separate `app.ts` and `server.ts`?** Supertest imports `app` and sends requests in the same process: no port, no running server. `server.ts` only calls `listen` and handles the shutdown.

**Why `npm ci` in CI?** It installs exactly the lockfile and never changes it. `npm install` can pick other versions, and then CI tests code that nobody has on a laptop.

**Why integration tests matter more for backend bugs?** Most bugs are in the wiring: the middleware order, a schema that does not match the route, a wrong status. Only a real request through the real stack finds them. (Example: the webhook race test found a real bug in the receipt insert.)

## Week 3, day 1: RBAC

**Why roles AND permissions, not only roles?** A route asks for ONE permission (`documents:delete`), not a list of roles. A new role is a new row with its permissions; no route changes.

**Why join tables, not `roles: String[]` on the user?** I can query them ("all admins" is a JOIN), they carry metadata (`assignedBy`, `assignedAt`) for the audit, and a deleted role is removed from the users by the cascade.

**Why keep the tier apart from the roles?** Two different questions. Role = WHAT you may do. Tier = HOW MUCH (5 documents for free, 50 for pro). A free member and a pro member have the same permissions.

**Why 404 and not 403 for another user's document?** 403 says "this ID exists, but not for you". 404 says nothing. The test checks that the two answers are identical.

**Why log role changes?** A wrong role assignment can leak data. The audit row says who gave which role to whom, and when.

**Where to cache the permissions?** In Redis, per user, with a short TTL, and deleted when a role changes (week 4, caching). Today it is one query per request.

**A role is deleted?** The `UserRole` rows go with it (cascade). The users lose its permissions at the next request, because the JWT has no roles in it.

**My change: no role in the JWT.** A token lives 15 minutes. With the role inside it, a revoked admin stays admin for up to 15 minutes. The permissions come from the database on each request, so a revoke stops at once (a test checks it with the same token).

## Week 3, day 2: multi-entity business logic

**What is an aggregate root?** The entity that owns a group: Document owns its chunks, Conversation owns its messages. Each change to the group goes through the root, so its service holds the rules. That is why there is no ChunkService.

**Why `Promise.all` for the list and the count?** Two independent queries: run together, the request waits for the slower one, not for both one after the other.

**Cursor or offset pagination?** Offset (`skip/take`) allows "page 5" and is simple. It can skip or repeat a row when rows are added while you page. A cursor ("20 after this ID") is stable and fast on big tables: for an infinite feed.

**Why no external API call inside a transaction?** The transaction holds a database connection and its locks for the whole call. A 3-second API call blocks other queries for 3 seconds. Do the slow call first, then write in a short transaction.

**Soft delete vs hard delete.** Soft = set `deletedAt`; the row stays, every query hides it, restore is possible, the audit has it. Hard = the row is gone. Soft is for users; hard is for a cleanup job later (for example after 30 days).

**Why soft-delete the document but not the chunks?** Every chunk query goes through the document and checks `deletedAt`. A restore then brings back the chunks with no work. The cascade deletes them only at a hard delete.

**The usage log fails inside the `sendMessage` transaction?** Everything rolls back: no message, no `updatedAt` change. The test makes the log fail with a database trigger and checks that no message is left.

**Why events for the audit log?** The service does its one job. The log is a side effect: a failed log write does not fail the upload, and a new side effect is a new listener.

## Week 3, day 3: queues

**Why a queue and not the request handler?** Processing can take minutes. The user gets 202 at once; a worker does the work, and a crash does not lose it.

**Why Redis and not an in-memory queue?** Memory is gone when the process stops. Redis keeps the jobs through a restart, and several worker processes can share one queue.

**Why exponential backoff?** If the database is overloaded, a fast retry makes it worse. 2 s, 4 s, 8 s gives the system time to recover.

**What makes a job idempotent?** Two runs give the same result as one. The worker deletes the old chunks first, in the same transaction, and a unique index on `(documentId, index)` blocks copies. The job ID is the document ID, so two adds make one job.

**Why "failed" only on the last attempt?** Before that, BullMQ retries. The user must not see "failed" for a document that will be ready in 4 seconds. A permanent error (`UnrecoverableError`) is the exception: it stops at once.

**What is a dead letter queue?** A holding area for jobs that failed on every attempt. I look at them in Bull Board, repair the cause, and retry or close them.

**Why 202 and not 201?** 201 means "created and ready". The document exists, but it is not processed: 202 = accepted, the work continues. The `Location` header points to the status URL.

**When a separate worker process?** In production. Heavy work then cannot slow the API, and I scale the two apart. `RUN_WORKERS_IN_API=false` + `npm run start:worker`.

## Week 3, day 4: external API integration

**Why one Axios instance per service?** Each service has its own base URL, auth header, timeout and rate-limit header. A global instance would mix them.

**Why a timeout on every call?** Without one, a hung connection blocks a worker for ever. The timeout fits the call: 2 s for a health check, 30 s for an AI answer.

**Why retry 429 and 503, not 400 and 401?** 429 and 5xx are temporary: the same request can succeed later. 400 and 401 are our mistake: the same request fails again, costs money and uses the rate limit. For 429 I wait for `Retry-After`.

**What does a circuit breaker add to retries?** Retries help with one failed call. When the service is down, each request still waits for the timeout and every retry. The breaker opens after many failures and answers at once (503) with no call, then tests one call after 30 s.

**Why the raw body for the signature?** The HMAC is over the exact bytes. Parsed and printed again, the JSON can have other spaces or key order, so the hash changes. A test sends the same JSON with other spaces to prove it.

**Why `timingSafeEqual` and not `===`?** `===` stops at the first different byte, so the time leaks how many bytes were right. `timingSafeEqual` always takes the same time.

**Why answer 202 fast?** A provider that waits too long thinks the delivery failed and sends it again.

**Why `processedAt` only after success?** A failed run leaves it null, so a retry does the work again. If I set it first, a failure would mark an event done that never happened.

**My change: a queue for the webhook work.** After the 202 the provider will NOT send again. If the work ran in the request and failed, the event would be lost. The job in Redis survives a crash and retries.

## Week 4, day 1: caching

**Why a separate Redis connection for the cache?** BullMQ needs `maxRetriesPerRequest: null`: its blocking commands wait for ever. A cache read must fail fast. My cache connection gives up after one retry and one second, and the code reads the database. A slow cache is worse than no cache.

**Why cache-aside and not read-through or write-through?** Cache-aside needs no special cache layer. The code decides what to cache and when. Write-through writes each change to the cache and the database: slower writes, and many values that nobody reads. DocuChat reads much more than it writes, and a short stale window is acceptable.

**Why SCAN and not KEYS?** Redis runs one command at a time. `KEYS` reads the whole keyspace in one step, so every other client waits. `SCAN` reads it in small batches, and other commands run between the batches.

**What is a cache stampede?** A popular key expires, and 200 requests miss at the same moment. All 200 run the same expensive query. With the lock, one request reads the database and the other 199 wait and then read the cache. The lock expires after 5 s, so a crashed holder cannot block the key for ever.

**no-cache vs no-store.** `no-cache`: you may keep a copy, but you must ask the server first (with the ETag; the answer is often `304` and no body). `no-store`: keep nothing, not even in the browser. Tokens and passwords get `no-store`.

**Why 5 minutes for permissions and 7 days for embeddings?** The TTL is the longest time that a stale value is acceptable. Permissions are security data: short. An embedding of the same text never changes: long. (For permissions I also invalidate at once.)

**Why TTL AND invalidation?** Invalidation is the fast path: a change is visible at once. TTL is the safety net: if an invalidation is lost (Redis error, a direct database write), the stale value lives at most one TTL.

**What not to cache.** Data that changes on each request (the messages of an active chat). Data that is cheap to compute (the JWT check: local crypto, no database). Data with its own store (BullMQ job state). Personal data in a shared cache with no user in the key.

**My change: a version in each value.** Request A misses and reads the database. Then an admin revokes a role and deletes the key. Then A writes the OLD permissions to the cache: stale for 5 minutes. With a version number, A writes the old version, and the next read sees that the version is old and treats it as a miss. A test checks this race.

**My change: awaited invalidation for permissions.** An event listener runs after the answer, and `safeListener` hides its errors. For a revoked admin role, "maybe in a few minutes" is not acceptable, so the service waits for the delete before it answers.

## Week 4, day 2: rate limiting

**Why a sliding window and not a fixed window?** A fixed window resets at the boundary. A client can send 100 requests at 0:59 and 100 more at 1:00: 200 in two seconds. The sliding window counts the last 60 seconds, so the second burst is refused. My version keeps two counters and weights the previous one, so it needs no list of timestamps.

**Why Redis and not memory?** With 3 API instances, in-memory counters give each client 3x the limit, and a restart resets them. Redis is one shared counter for all instances. The check and the increment run in one Lua script, so the count is exact.

**Why different limits for different endpoints?** The cost is different. A read costs one cached query. An upload starts a processing job (embeddings later). A chat message will call the LLM and costs money. Each expensive action has its own budget.

**Why the IP for auth and the user ID for the API?** Before login there is no user, so the IP is the only key. After login, the user ID follows the user across networks, and two users behind one office NAT do not share a counter.

**Why stack limiters?** The general limiter protects the server from volume. The upload limiter protects the expensive work. A user can have reads left and no uploads left. The headers show the tighter limiter.

**Why is a fingerprint not enough as the only defense?** Each part of it comes from the client: the User-Agent and the other headers are easy to change. I use it as a signal in the logs, not as a limit key. If it were a key, a new User-Agent on each request would get a new, empty counter.

**Rate limiting vs abuse detection.** Rate limiting counts the volume and blocks at once. Abuse detection looks at the behaviour (60 different documents in 5 minutes, many failed logins from one IP). That user can be under each limit and still be a scraper.

**Why INCR and not read + 1 + write?** Two requests read 3 at the same moment, and both write 4: one failure is lost. `INCR` runs inside Redis in one step, so 10 parallel failures give exactly 10.

**My change: fail open.** If Redis is down, the limiter lets the request through and logs an error. The other choice (refuse everything) would turn a Redis problem into a full outage.

**My change: IPv6 /64.** One IPv6 customer usually gets a /64 network: billions of addresses. A key per address lets a client take a new address for each request and never hit the limit.

## Week 4, day 3: security hardening

**Why sanitize if Prisma already stops SQL injection?** They are different attacks. Prisma stops SQL injection: the input never becomes SQL. XSS is about the OUTPUT: a title with a `<script>` tag runs in the browser of the next person who sees it in an HTML page (an admin page, an email). Prisma stores that title without a problem.

**Validation vs sanitization.** Validation (Zod) checks the shape and refuses bad input: a string, 1 to 500 characters, an email. Sanitization changes the content and removes the danger: the HTML tags. A valid string can still be dangerous. My order: remove the tags, THEN check the length.

**Why not `origin: '*'`?** Then any web page can call our API from the browser of a user. With tokens in headers the risk is smaller, but a list of our own origins is the safe default. It also stops other sites from building on our API with our users' browsers.

**What does `credentials: true` enable?** The browser sends cookies (and HTTP auth) with a cross-origin request, and the page can read the answer. We send the JWT in the `Authorization` header, so we do not need it. I keep it `false`: if we add a cookie later, no other site can use it.

**Why `default-src 'none'` on an API?** The API serves JSON, not pages. It needs no script, style or frame. If an attacker gets HTML into an answer, the browser still runs nothing. The two HTML pages (Swagger UI, Bull Board) get their own, wider policy.

**Why scrub error messages instead of not logging them?** The errors are what we need in an incident. A database error with the connection string is still useful without the password. So we keep the message and remove only the secret.

**How to rotate the JWT access secret with zero downtime?** Set the new secret and put the old one in `JWT_ACCESS_SECRET_PREVIOUS`. New tokens use the new secret. Old tokens still pass with the previous secret until they expire (15 minutes). After 15 minutes, remove the old secret. No user must log in again.

**Why is regex-based prompt injection defense not enough?** An attacker writes the same instruction in other words, in another language, in base64, or hides it inside an uploaded document. A list of patterns only catches the common forms. The real defense has layers: a strict system prompt, document text marked as data, a model with few tools and permissions, and checks on the output.

## Week 4, day 4: observability

**Why structured JSON logs?** Each field can be searched, counted and alerted on: "each error of user abc-123 in the last hour". A sentence like "User abc-123 uploaded xyz" is only text: a tool cannot filter on the user.

**Why log levels?** Production must show the problems, not the noise. At level `info`, the `debug` lines are not written: less disk, less cost, and the errors are easy to find. In development I turn on `debug`.

**What is a correlation ID?** One ID for one request. Each log line of that request has it: the route, the service, the cache, the queue job. A user gives me the ID from the `X-Correlation-Id` header, and one search shows the full story. Without it, the lines of 100 parallel requests are mixed, and I cannot tell which line belongs to which request.

**Counter, gauge, histogram.** A counter only goes up (requests, errors); Prometheus computes the rate. A gauge goes up and down (jobs in the queue, memory). A histogram puts each value in a bucket (request time), so I can compute p50, p95 and p99. An average hides the slow 1 %.

**Why normalize the paths?** Each label value is a separate time series in Prometheus. With the raw path, each document ID makes a new series: thousands of series, and Prometheus runs out of memory (cardinality explosion). `/documents/:id` is one series for all documents. A random 404 URL gets the one label `unmatched`.

**Liveness vs readiness.** Liveness: is the process alive? If not, restart it. Readiness: can it serve now? If not, send no traffic, but do not restart. If the database is down, a restart of each API instance does not help and makes the outage worse; so liveness does not check the database.

**Why is a health check that always says 200 worse than none?** It lies. The load balancer sends traffic to an instance that cannot reach the database, and each user gets errors. With no check, at least nobody trusts it.

**Why are correlation IDs "80 % of the value for 20 % of the effort"?** With one ID in each log line, I can follow a request through the API and the worker. Full OpenTelemetry adds spans with exact times for each step and a timeline view, but it needs an SDK, a collector and a tracing backend. For one API and one worker, the ID answers most incident questions.

**My change: AsyncLocalStorage.** The lesson passes the ID as a parameter into each service. Then each function must remember it, and the services carry an HTTP detail. With `AsyncLocalStorage`, the request logger sets the context once, and the logger adds the ID to each line by itself. The worker runs each job in the context of the request that queued it.
