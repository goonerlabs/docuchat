import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import { getDeadLetterQueue } from "../queues/dead-letter.queue.js";
import { getDocumentQueue } from "../queues/document.queue.js";
import { getWebhookQueue } from "../queues/webhook.queue.js";

// Bull Board: a web page with each queue, its jobs, their progress and their errors.
// An admin can retry a failed job or look at the DLQ here.
export function createBullBoardRouter(basePath: string) {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(basePath);
  createBullBoard({
    queues: [
      new BullMQAdapter(getDocumentQueue()),
      new BullMQAdapter(getWebhookQueue()),
      new BullMQAdapter(getDeadLetterQueue(), { readOnlyMode: true }),
    ],
    serverAdapter,
  });
  return serverAdapter.getRouter();
}
