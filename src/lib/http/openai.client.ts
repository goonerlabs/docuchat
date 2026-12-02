import { config } from "../config.js";
import { createBreaker } from "./breaker.js";
import { createServiceClient } from "./client.js";
import { withRetry } from "./retry.js";

// The OpenAI client: set up once, used everywhere (embeddings in week 4).
// Timeout 30 s: an AI call can be slow. A health check would get 2 s.
export const openaiClient = createServiceClient({
  name: "openai",
  baseURL: config.OPENAI_BASE_URL,
  timeoutMs: 30_000,
  headers: config.OPENAI_API_KEY ? { Authorization: `Bearer ${config.OPENAI_API_KEY}` } : {},
  rateLimitRemainingHeader: "x-ratelimit-remaining-requests",
  rateLimitWarnBelow: 50,
});

// breaker( retry( client ) ): the breaker sees one result for each call, after the retries.
async function callOpenAI(path: string, body: unknown) {
  const response = await withRetry(() => openaiClient.post(path, body), { label: "openai" });
  return response.data as unknown;
}

// timeout: 3 attempts x 30 s + the waits. Shorter than that would stop a call that is still retrying.
export const openai = createBreaker("OpenAI", callOpenAI, { timeoutMs: 100_000 });
