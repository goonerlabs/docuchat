import { isAxiosError, type AxiosError } from "axios";
import { logger } from "../logger.js";

// Which failures can succeed on a second try (TRANSIENT), and which never will (PERMANENT)?
//   No answer (timeout, network)  -> retry
//   408, 429, 5xx                 -> retry (429 with the Retry-After wait)
//   400, 401, 403, 404, 422 ...   -> do NOT retry: a 400 is still a 400 in 5 seconds
export function isRetryable(error: unknown): boolean {
  if (!isAxiosError(error)) return false; // our own bug: a retry does not repair it
  if (!error.response) return error.code !== "ERR_CANCELED";
  const status = error.response.status;
  return status === 408 || status === 429 || status >= 500;
}

const MAX_RETRY_AFTER_MS = 60_000;

// Retry-After can be seconds ("120") OR an HTTP date ("Wed, 21 Oct 2026 07:28:00 GMT").
// The lesson uses parseInt only: a date gives NaN, and setTimeout(NaN) waits 0 ms.
export function retryAfterMs(error: AxiosError): number | undefined {
  const header = error.response?.headers?.["retry-after"];
  if (header === undefined || header === null) return undefined;
  const value = String(header).trim();
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  return Math.min(ms, MAX_RETRY_AFTER_MS); // a server cannot make us wait for an hour
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number; label?: string } = {},
): Promise<T> {
  const { maxAttempts = 3, baseDelayMs = 1000, label = "http" } = options;

  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryable(error) || attempt >= maxAttempts) throw error;

      // The server's Retry-After wins. Without it: exponential backoff (1 s, 2 s, 4 s ...)
      // with a small random "jitter", so 100 clients do not all retry at the same moment.
      const backoff = baseDelayMs * 2 ** (attempt - 1);
      const delayMs = retryAfterMs(error as AxiosError) ?? backoff + Math.floor(Math.random() * baseDelayMs * 0.1);
      logger.warn({ event: "http:retry", label, attempt, delayMs, status: (error as AxiosError).response?.status });
      await sleep(delayMs);
    }
  }
}
