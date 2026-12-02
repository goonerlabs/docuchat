import { Queue } from "bullmq";
import { queueOptions } from "./connection.js";

// The dead letter queue (DLQ): a holding area for jobs that failed on EACH attempt.
// It has no worker. An admin looks at the jobs in Bull Board (/admin/queues) and decides:
// retry with other settings, repair the data, or accept the failure.
let queue: Queue | undefined;

export function getDeadLetterQueue(): Queue {
  queue ??= new Queue("dead-letter", queueOptions());
  return queue;
}

export async function moveToDeadLetter(data: {
  originalQueue: string;
  originalJobId: string | undefined;
  data: unknown;
  error: string;
  attempts: number;
}) {
  await getDeadLetterQueue().add("failed-job", { ...data, failedAt: new Date().toISOString() });
}
