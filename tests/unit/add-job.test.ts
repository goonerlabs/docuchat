import type { Queue } from "bullmq";
import { describe, expect, it, vi } from "vitest";
import { withTimeout } from "../../src/lib/with-timeout.js";
import { addJob, QUEUE_TIMEOUT_MS } from "../../src/queues/add-job.js";

const never = () => new Promise<never>(() => undefined);

describe("withTimeout", () => {
  it("gives the result, the error of the work, or a timeout error", async () => {
    await expect(withTimeout(Promise.resolve(7), 50)).resolves.toBe(7);
    await expect(withTimeout(Promise.reject(new Error("no")), 50)).rejects.toThrow("no");
    await expect(withTimeout(never(), 10)).rejects.toThrow("timeout after 10 ms");
  });
});

describe("addJob", () => {
  it("Redis is down: a 503 after the limit, not a request that waits for ever", async () => {
    vi.useFakeTimers();
    try {
      const queue = { name: "q", remove: never, add: never } as unknown as Queue<object>;
      const result = expect(addJob(queue, "work", {}, "job-1")).rejects.toMatchObject({ statusCode: 503, code: "QUEUE_UNAVAILABLE" });
      await vi.advanceTimersByTimeAsync(QUEUE_TIMEOUT_MS);
      await result;
    } finally {
      vi.useRealTimers();
    }
  });
});
