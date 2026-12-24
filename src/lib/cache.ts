import crypto from "node:crypto";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { cacheOperations } from "./metrics.js";

// The Redis cache (week 4 day 1). The same Redis server as BullMQ, but a SEPARATE connection:
// - BullMQ needs maxRetriesPerRequest: null (its blocking commands wait for ever).
// - A cache read must fail FAST. A slow cache is worse than no cache, so the cache connection
//   gives up after one retry and one second, and the code then reads the database.
//
// keyPrefix puts each key in our namespace: "permissions:u1" is "docuchat:permissions:u1" in Redis.
let client: Redis | undefined;

export function getCacheRedis(): Redis {
  if (!client) {
    client = new Redis(config.REDIS_URL, {
      keyPrefix: config.REDIS_KEY_PREFIX,
      maxRetriesPerRequest: 1,
      commandTimeout: 1000,
    });
    client.on("error", (err) => logger.error({ event: "cache:redis-error", err: err.message }));
  }
  return client;
}

export async function closeCacheRedis() {
  if (client) {
    await client.quit().catch(() => undefined);
    client = undefined;
  }
}

// Each cache entry MUST expire. The TTL says how long a stale value is acceptable.
export const CACHE_TTL = {
  PERMISSIONS: 300, // 5 min: security data, so short (and deleted at once when a role changes)
  DOCUMENT: 600, // 10 min: the title and the status change seldom
  CONVERSATION_LIST: 120, // 2 min: changes with each new message
  EMBEDDING: 604_800, // 7 days: the same text always gives the same vector (week 5)
  RAG_RESULT: 3600, // 1 hour: an LLM answer costs money; the documents change seldom
} as const;

// A version key must live longer than any value that it guards (see cacheGetOrSet).
const VERSION_TTL = CACHE_TTL.EMBEDDING + 86_400;

// The key names in ONE place, so a reader and an invalidation never use two spellings.
export const cacheKeys = {
  permissions: (userId: string) => `permissions:${userId}`,
  document: (documentId: string) => `doc:${documentId}`,
  conversationList: (userId: string, page: number, limit: number) => `conv:${userId}:list:${page}:${limit}`,
  // One version for ALL pages of the list of a user: one bump makes each page stale.
  conversationListVersion: (userId: string) => `conv:${userId}:ver`,
  embedding: (text: string) => `embed:${hashKey(text)}`,
  ragResult: (question: string, documentId: string) => `rag:${hashKey(question, documentId)}`,
};

// A short, fixed-length key from long input (a question, a chunk of text).
export function hashKey(...parts: string[]): string {
  return crypto.createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

const versionKeyOf = (key: string) => `${key}:ver`;
const lockKeyOf = (key: string) => `lock:${key}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// What is stored: the value and the version of the source data when it was read.
type Entry<T> = { v: number; d: T };

export type CacheOptions<T> = {
  /** The key whose number goes up at each change. Default: "<key>:ver". */
  versionKey?: string;
  /** JSON has no Date type: give back the Date fields after a read from the cache. */
  revive?: (value: T) => T;
};

async function readEntry<T>(key: string, versionKey: string) {
  // ONE round trip for the value and its version.
  const [raw, ver] = await getCacheRedis().mget(key, versionKey);
  const version = Number(ver ?? 0);
  if (raw) {
    try {
      const entry = JSON.parse(raw) as Entry<T>;
      // A value from an OLDER version is stale: a change happened after it was read.
      if (entry.v === version) return { hit: true as const, value: entry.d, version };
    } catch {
      // A broken entry is a miss.
    }
  }
  return { hit: false as const, version };
}

async function writeEntry<T>(key: string, versionKey: string, version: number, value: T, ttlSeconds: number) {
  await getCacheRedis()
    .multi()
    .set(key, JSON.stringify({ v: version, d: value } satisfies Entry<T>), "EX", ttlSeconds)
    // The version key must not expire before the value (GT = only make the TTL longer).
    .expire(versionKey, ttlSeconds + 60, "GT")
    .exec();
}

/** The cached value, or null. A Redis error is a miss: the cache never breaks a request. */
export async function cacheGet<T>(key: string, options: CacheOptions<T> = {}): Promise<T | null> {
  try {
    const entry = await readEntry<T>(key, options.versionKey ?? versionKeyOf(key));
    cacheOperations.inc({ operation: "get", result: entry.hit ? "hit" : "miss" });
    if (!entry.hit) return null;
    return options.revive ? options.revive(entry.value) : entry.value;
  } catch (err) {
    cacheOperations.inc({ operation: "get", result: "error" });
    logger.warn({ event: "cache:read-failed", key, err: (err as Error).message });
    return null;
  }
}

/** Store a value with a TTL. A Redis error is logged, not thrown. */
export async function cacheSet<T>(key: string, value: T, ttlSeconds: number, options: CacheOptions<T> = {}) {
  const versionKey = options.versionKey ?? versionKeyOf(key);
  try {
    const ver = await getCacheRedis().get(versionKey);
    await writeEntry(key, versionKey, Number(ver ?? 0), value, ttlSeconds);
  } catch (err) {
    logger.warn({ event: "cache:write-failed", key, err: (err as Error).message });
  }
}

/**
 * Invalidate one key: delete it AND increase its version.
 * The version stops a race: a request that read the database BEFORE the change, and writes the
 * cache AFTER the delete, writes the old version number, so its value is never used.
 * Returns false when Redis failed: then the old value can stay until its TTL ends. A caller for which
 * that is a security problem (permissions) must check the result.
 */
export async function cacheDel(key: string, versionKey = versionKeyOf(key)): Promise<boolean> {
  try {
    await getCacheRedis().multi().del(key).incr(versionKey).expire(versionKey, VERSION_TTL).exec();
    return true;
  } catch (err) {
    // The database change is done; the TTL removes the old value later. Say it loudly.
    logger.error({ event: "cache:invalidate-failed", key, err: (err as Error).message });
    return false;
  }
}

/** Invalidate a GROUP of keys that share one version key (for example each page of a list). */
export async function cacheBump(versionKey: string) {
  try {
    // INCR first, as one plain command: ioredis writes it to the socket at once (in this tick),
    // so it reaches Redis before any later read on this connection.
    const redis = getCacheRedis();
    await redis.incr(versionKey);
    await redis.expire(versionKey, VERSION_TTL);
  } catch (err) {
    logger.error({ event: "cache:invalidate-failed", key: versionKey, err: (err as Error).message });
  }
}

/**
 * Delete each key that matches a pattern (for example "conv:u1:*").
 * SCAN, never KEYS: KEYS reads the full keyspace in one blocking step and stops every other
 * client; SCAN reads it in small batches.
 * The ioredis trap: keyPrefix is NOT added to a SCAN pattern, and SCAN returns the keys WITH the
 * prefix. So we add the prefix to the pattern ourselves and remove it before DEL (DEL adds it again).
 */
export async function cacheDelPattern(pattern: string): Promise<number> {
  const redis = getCacheRedis();
  const prefix = config.REDIS_KEY_PREFIX;
  let deleted = 0;
  const stream = redis.scanStream({ match: `${prefix}${pattern}`, count: 100 });
  for await (const keys of stream as AsyncIterable<string[]>) {
    if (keys.length === 0) continue;
    deleted += await redis.del(...keys.map((k) => k.slice(prefix.length)));
  }
  return deleted;
}

// Delete the lock only if it is still OURS. Without the check, a slow holder whose lock expired
// would delete the lock of the next holder.
const RELEASE_LOCK = `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end`;

const LOCK_MS = 5000;
const WAIT_STEP_MS = 50;
const WAIT_STEPS = 20; // at most 1 s of waiting for another request to fill the cache

/**
 * Cache-aside with stampede protection.
 * 1. Read the cache. A hit returns at once.
 * 2. A miss: take a lock (SET NX PX). Only the lock holder reads the source and fills the cache.
 * 3. The other requests wait in short steps and read the cache again.
 * 4. If the holder is too slow, a waiter reads the source itself (it does not write the cache).
 * A Redis error at any step: read the source. The cache is an optimisation, never a dependency.
 * null and undefined are never cached.
 */
export async function cacheGetOrSet<T>(
  key: string,
  ttlSeconds: number,
  fetch: () => Promise<T>,
  options: CacheOptions<T> = {},
): Promise<T> {
  const versionKey = options.versionKey ?? versionKeyOf(key);
  const revive = (v: T) => (options.revive ? options.revive(v) : v);
  const redis = getCacheRedis();

  let version: number;
  try {
    const first = await readEntry<T>(key, versionKey);
    cacheOperations.inc({ operation: "get", result: first.hit ? "hit" : "miss" });
    if (first.hit) {
      logger.debug({ event: "cache:hit", key });
      return revive(first.value);
    }
    version = first.version;
  } catch (err) {
    cacheOperations.inc({ operation: "get", result: "error" });
    logger.warn({ event: "cache:read-failed", key, err: (err as Error).message });
    return fetch();
  }
  logger.debug({ event: "cache:miss", key });

  const token = crypto.randomUUID();
  const locked = await redis.set(lockKeyOf(key), token, "PX", LOCK_MS, "NX").catch(() => null);

  if (!locked) {
    for (let i = 0; i < WAIT_STEPS; i++) {
      await sleep(WAIT_STEP_MS);
      const again = await readEntry<T>(key, versionKey).catch(() => null);
      if (again?.hit) return revive(again.value);
    }
    return fetch();
  }

  try {
    const value = await fetch();
    if (value !== null && value !== undefined) {
      await writeEntry(key, versionKey, version, value, ttlSeconds).catch((err) =>
        logger.warn({ event: "cache:write-failed", key, err: (err as Error).message }),
      );
    }
    return value;
  } finally {
    await redis.eval(RELEASE_LOCK, 1, lockKeyOf(key), token).catch(() => undefined);
  }
}
