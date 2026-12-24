import { afterEach, expect, it, vi } from "vitest";

vi.mock("dotenv/config", () => ({})); // the .env file of a developer must not change the result
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("a server that forgets NODE_ENV runs as production: /admin/queues and /metrics stay closed", async () => {
  vi.stubEnv("NODE_ENV", undefined);
  vi.resetModules();
  const { config } = await import("../../src/lib/config.js");
  expect(config.NODE_ENV).toBe("production");
});
