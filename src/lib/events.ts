import { EventEmitter } from "node:events";
import { logger } from "./logger.js";

// One emitter for the full application (publish/subscribe).
// A service says "this happened". Listeners do the side effects.
//
// Events or a queue? (week 2 day 3)
// - Event: in the same process, fast (< 1 s), and it is OK to lose it on a crash (a log line, an audit row).
// - Queue (BullMQ + Redis): slow work, or work that MUST be done (document processing, webhooks).
export const appEvents = new EventEmitter();

// Node warns at 11 listeners for one event. 20 is sufficient for us.
appEvents.setMaxListeners(20);

// A listener is a side effect. It must NEVER stop the main operation.
// An error that leaves a listener can stop the Node process, so each listener goes through this wrapper.
export function safeListener<T>(name: string, work: (payload: T) => Promise<void> | void) {
  return async (payload: T) => {
    try {
      await work(payload);
    } catch (err) {
      logger.error({ event: "listener:failed", listener: name, err });
    }
  };
}
