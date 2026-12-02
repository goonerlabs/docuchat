import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from "axios";
import { logger } from "../logger.js";

// ONE Axios instance for EACH external service (not one global instance):
// each service has its own base URL, its own auth and its own correct timeout.

type Options = {
  name: string; // "openai", "stripe": the name in the logs
  baseURL: string;
  timeoutMs: number; // EACH call must have a timeout. With no timeout, a hung call blocks a worker for ever.
  headers?: Record<string, string>;
  // The header with "how many requests are left" (each provider has its own name).
  rateLimitRemainingHeader?: string;
  rateLimitWarnBelow?: number;
};

type TimedConfig = InternalAxiosRequestConfig & { metadata?: { startTime: number } };

export function createServiceClient(opts: Options): AxiosInstance {
  const client = axios.create({
    baseURL: opts.baseURL,
    timeout: opts.timeoutMs,
    headers: { "Content-Type": "application/json", "User-Agent": "DocuChat/1.0", ...opts.headers },
  });

  // Request interceptor: remember the start time (for the duration in the log).
  client.interceptors.request.use((config: TimedConfig) => {
    config.metadata = { startTime: Date.now() };
    logger.debug({ event: "http:out", service: opts.name, method: config.method?.toUpperCase(), url: config.url });
    return config;
  });

  client.interceptors.response.use(
    (response) => {
      const started = (response.config as TimedConfig).metadata?.startTime;
      logger.debug({
        event: "http:in",
        service: opts.name,
        status: response.status,
        url: response.config.url,
        durationMs: started ? Date.now() - started : undefined,
      });

      // Rate limit compliance (lesson 4.4): slow down BEFORE the 429, not after it.
      if (opts.rateLimitRemainingHeader) {
        const remaining = Number(response.headers[opts.rateLimitRemainingHeader.toLowerCase()]);
        if (Number.isFinite(remaining) && remaining < (opts.rateLimitWarnBelow ?? 50)) {
          logger.warn({ event: "http:rate-limit-low", service: opts.name, remaining });
        }
      }
      return response;
    },
    (error) => {
      const config = error.config as TimedConfig | undefined;
      const durationMs = config?.metadata?.startTime ? Date.now() - config.metadata.startTime : undefined;
      // Three different problems with three different repairs:
      if (error.response) {
        // 1. The server answered with an error status (4xx or 5xx).
        logger.warn({ event: "http:error-status", service: opts.name, status: error.response.status, url: config?.url, durationMs });
      } else if (error.request) {
        // 2. No answer: a timeout or a network error.
        logger.warn({ event: "http:no-response", service: opts.name, code: error.code, url: config?.url, durationMs });
      } else {
        // 3. We could not even send the request (bad URL, bad config): a bug on our side.
        logger.error({ event: "http:setup-error", service: opts.name, message: error.message });
      }
      // The log line never has the body or the headers: they can have the API key or user data.
      return Promise.reject(error);
    },
  );

  return client;
}
