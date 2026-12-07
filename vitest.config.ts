import { defineConfig } from "vitest/config";

// The tests use their own database (docuchat_test) and their own queue prefix, so they never
// delete development data or take development jobs. These values are for tests only. They are not real secrets.
export default defineConfig({
  test: {
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 20000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ?? "postgresql://docuchat:docuchat@localhost:5442/docuchat_test",
      REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6389/1",
      QUEUE_PREFIX: "docuchat-test",
      REDIS_KEY_PREFIX: "docuchat-test:app:",
      // Most test files send many requests from one IP. tests/rate-limit.test.ts turns it on.
      RATE_LIMIT_ENABLED: "false",
      QUEUE_BACKOFF_MS: "50",
      RUN_WORKERS_IN_API: "false",
      JWT_ACCESS_SECRET: "test-access-secret-test-access-secret-0001",
      JWT_REFRESH_SECRET: "test-refresh-secret-test-refresh-secret-002",
      JWT_EXPIRES_IN: "15m",
      REFRESH_TOKEN_EXPIRES_IN: "7d",
      WEBHOOK_SECRET: "test-webhook-secret-test-webhook-secret-003",
      OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
      exclude: ["src/generated/**", "src/config/**", "src/server.ts", "src/worker.ts", "src/types/**"],
    },
  },
});
