import { NotFoundError, UnprocessableError } from "../lib/errors.js";
import { conversationRepository } from "../repositories/conversation.repository.js";
import { documentRepository } from "../repositories/document.repository.js";

// The Conversation aggregate: the conversation is the root, its messages belong to it.
// There is no MessageService: each message goes through this service.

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

export async function listConversations(userId: string, page: number, limit: number) {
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
}

export async function createConversation(userId: string, data: { title?: string; documentId?: string }) {
  await checkDocument(data.documentId, userId);
  return conversationRepository.create({ userId, title: data.title ?? "New conversation", documentId: data.documentId });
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

  return conversationRepository.addExchange({ ...data, documentId: data.documentId ?? conversation.documentId ?? undefined });
}
