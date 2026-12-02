import { isAxiosError } from "axios";
import CircuitBreaker from "opossum";
import { ServiceUnavailableError } from "../errors.js";
import { logger } from "../logger.js";

// A circuit breaker for ONE external service. Do not share a breaker between two services:
// they fail independently, and an OpenAI failure must not stop the Stripe calls.
//
//   CLOSED    normal: calls go through, the breaker counts the failures
//   OPEN      too many failures: calls fail AT ONCE, with no network call
//   HALF-OPEN after resetTimeout: one test call. Success -> CLOSED. Failure -> OPEN again.
//
// Retries help with ONE failed call. The breaker helps when the service is DOWN: without it,
// each request waits for the timeout and all the retries, and the workers fill up.
export function createBreaker<TArgs extends unknown[], TResult>(
  name: string,
  action: (...args: TArgs) => Promise<TResult>,
  options: { timeoutMs: number; resetTimeoutMs?: number },
) {
  const breaker = new CircuitBreaker<TArgs, TResult>(action, {
    timeout: options.timeoutMs, // a little longer than the client timeout + the retries
    errorThresholdPercentage: 50, // OPEN when 50 % of the recent calls failed
    resetTimeout: options.resetTimeoutMs ?? 30_000, // HALF-OPEN after 30 s
    rollingCountTimeout: 60_000, // "recent" = the last 60 s
    rollingCountBuckets: 10,
    volumeThreshold: 5, // do not OPEN on 1 failure out of 1 call
    // A 4xx is OUR mistake (a bad request), not a sign that the service is down:
    // it must not count toward opening the breaker. (Not in the lesson.)
    errorFilter: (err: unknown) =>
      isAxiosError(err) && !!err.response && err.response.status < 500 && err.response.status !== 429,
  });

  breaker.on("open", () => logger.warn({ event: "breaker:open", service: name }));
  breaker.on("halfOpen", () => logger.warn({ event: "breaker:half-open", service: name }));
  breaker.on("close", () => logger.info({ event: "breaker:close", service: name }));

  // fire() through this function: an OPEN breaker gives our clean 503, not opossum's error.
  return {
    breaker,
    async fire(...args: TArgs): Promise<TResult> {
      try {
        return await breaker.fire(...args);
      } catch (err) {
        if (breaker.opened || (err as { code?: string }).code === "EOPENBREAKER") {
          throw new ServiceUnavailableError(`${name} is temporarily unavailable. Try again shortly.`, "UPSTREAM_UNAVAILABLE");
        }
        throw err;
      }
    },
  };
}
