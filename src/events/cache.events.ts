import { cacheBump, cacheKeys } from "../lib/cache.js";
import { appEvents, safeListener } from "../lib/events.js";
import { CONVERSATION_EVENTS, type ConversationChangedEvent } from "../services/conversation.service.js";

// Event-driven cache invalidation (week 4 day 1, lesson 1.3).
// TTL is the safety net: a value is stale for at most its TTL, even if an event is lost.
// The event is the fast path: the change is visible at once.
//
// Which data uses an event, and which does not:
// - Conversation lists (here): not security data, and the service must not know each list
//   that shows a conversation. The listener sends ONE command (INCR of the version key) before
//   the HTTP answer goes out, and Redis runs the commands of one connection in order. So the
//   next read sees the new version. A test checks this.
// - Permissions: NOT by event. The rbac service awaits the invalidation before it answers,
//   because an event listener runs later and hides its errors (see rbac.service.ts).
// - One document: the repository invalidates in each write (the worker writes too).
appEvents.on(
  CONVERSATION_EVENTS.CHANGED,
  safeListener<ConversationChangedEvent>("cache-conversation-list", async (data) => {
    await cacheBump(cacheKeys.conversationListVersion(data.userId));
  }),
);
