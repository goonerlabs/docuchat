import { CACHE_TTL, cacheGetOrSet, cacheKeys } from "../lib/cache.js";
import { NotFoundError, UnprocessableError } from "../lib/errors.js";
import { SECURITY_EVENTS, type SuspiciousActivityEvent } from "../events/security.events.js";
import { appEvents } from "../lib/events.js";
import { detectPromptInjection } from "../lib/prompt-guard.js";
import { conversationRepository } from "../repositories/conversation.repository.js";
import { documentRepository } from "../repositories/document.repository.js";

// The Conversation aggregate: the conversation is the root, its messages belong to it.
// There is no MessageService: each message goes through this service.

// "The list of conversations of this user changed." Listener: events/cache.events.ts.
export const CONVERSATION_EVENTS = {
  CHANGED: "conversation:changed",
} as const;
export type ConversationChangedEvent = { userId: string; conversationId: string };

// The document in the body must exist, must not be deleted, and must be the user's.
// The JSON is correct, so a bad document is a broken business rule: 422, not 400.
async function checkDocument(documentId: string | undefined, userId: string) {
  if (!documentId) return;
  const doc = await documentRepository.findActiveById(documentId);
  if (!doc || doc.userId !== userId) {
    throw new UnprocessableError("The document does not exist", [
      { field: "documentId", message: "Document not found" },
    ]);
  }
}

// Cached for 2 minutes. Each page has its own key, and all pages of a user share ONE version
// key: a new conversation or a new message bumps it, and each page is stale at once.
// (The values are sent as JSON, so the Date fields can stay strings after a cache hit.)
export async function listConversations(userId: string, page: number, limit: number) {
  return cacheGetOrSet(
    cacheKeys.conversationList(userId, page, limit),
    CACHE_TTL.CONVERSATION_LIST,
    async () => {
      const { rows, total } = await conversationRepository.listWithLastMessage(userId, page, limit);
      return {
        items: rows.map((c) => ({
          id: c.id,
          title: c.title,
          documentId: c.documentId,
          messageCount: c._count.messages,
          lastMessage: c.messages[0] ?? null,
          updatedAt: c.updatedAt,
        })),
        total,
      };
    },
    { versionKey: cacheKeys.conversationListVersion(userId) },
  );
}

function changed(userId: string, conversationId: string) {
  appEvents.emit(CONVERSATION_EVENTS.CHANGED, { userId, conversationId } satisfies ConversationChangedEvent);
}

export async function createConversation(userId: string, data: { title?: string; documentId?: string }) {
  await checkDocument(data.documentId, userId);
  const conversation = await conversationRepository.create({
    userId,
    title: data.title ?? "New conversation",
    documentId: data.documentId,
  });
  changed(userId, conversation.id);
  return conversation;
}

export async function listMessages(conversationId: string, userId: string, page: number, limit: number) {
  const conversation = await conversationRepository.findOwned(conversationId, userId);
  if (!conversation) throw new NotFoundError("Conversation not found");
  return conversationRepository.listMessages(conversationId, page, limit);
}

export async function sendMessage(data: { conversationId: string; userId: string; content: string; documentId?: string }) {
  // The checks and the reads come BEFORE the transaction; the transaction has only the writes.
  const conversation = await conversationRepository.findOwned(data.conversationId, data.userId);
  if (!conversation) throw new NotFoundError("Conversation not found");
  await checkDocument(data.documentId, data.userId);

  // Prompt injection, layer 1 (week 4 day 3). The message is stored as the user wrote it (the
  // audit needs the original). The AI step (week 5) sends check.sanitized to the model, never
  // the raw text. A match is not refused: a pattern can match an honest question.
  // The security listener writes the warning (no message text in the log: it can hold personal data).
  const check = detectPromptInjection(data.content);
  if (check.isSuspicious) {
    appEvents.emit(SECURITY_EVENTS.SUSPICIOUS_ACTIVITY, {
      kind: "prompt-injection",
      userId: data.userId,
      count: check.matched,
    } satisfies SuspiciousActivityEvent);
  }

  const result = await conversationRepository.addExchange({
    ...data,
    documentId: data.documentId ?? conversation.documentId ?? undefined,
  });
  changed(data.userId, data.conversationId); // the last message and the order of the list changed
  return result;
}
