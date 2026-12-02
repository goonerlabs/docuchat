import { getDeadLetterQueue } from "../src/queues/dead-letter.queue.js";
import { getDocumentQueue } from "../src/queues/document.queue.js";
import { getWebhookQueue } from "../src/queues/webhook.queue.js";

// Remove all jobs of the test queues (prefix "docuchat-test"), so each file starts clean.
export async function emptyQueues() {
  for (const q of [getDocumentQueue(), getWebhookQueue(), getDeadLetterQueue()]) {
    await q.obliterate({ force: true });
  }
}
