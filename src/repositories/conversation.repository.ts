import { prisma } from "../lib/prisma.js";

export const conversationRepository = {
  async create(data: { userId: string; title: string; documentId?: string }) {
    return prisma.conversation.create({ data });
  },

  async findByUser(userId: string) {
    return prisma.conversation.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
  },

  async findOwned(id: string, userId: string) {
    return prisma.conversation.findFirst({ where: { id, userId, deletedAt: null } });
  },

  // The list WITH the last message and the message count, in ONE query: no N+1.
  // (N+1 = 1 query for the list, then 1 more query for each conversation in a loop.)
  async listWithLastMessage(userId: string, page: number, limit: number) {
    const where = { userId, deletedAt: null };
    const [rows, total] = await Promise.all([
      prisma.conversation.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1, // only the last message
            select: { content: true, role: true, createdAt: true },
          },
          _count: { select: { messages: true } }, // a COUNT, not all the messages in memory
        },
      }),
      prisma.conversation.count({ where }),
    ]);
    return { rows, total };
  },

  async listMessages(conversationId: string, page: number, limit: number) {
    const where = { conversationId };
    const [items, total] = await Promise.all([
      prisma.message.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.message.count({ where }),
    ]);
    return { items, total };
  },

  // Sending a message = 4 writes. They must ALL succeed, or NONE (a transaction).
  // Each write uses "tx", not "prisma": a write on "prisma" is OUTSIDE the transaction
  // and does not roll back.
  async addExchange(data: { conversationId: string; userId: string; content: string; documentId?: string }) {
    return prisma.$transaction(async (tx) => {
      const userMessage = await tx.message.create({
        data: { conversationId: data.conversationId, documentId: data.documentId, role: "user", content: data.content },
      });

      // Week 4: the RAG answer comes here. The LLM call must be OUTSIDE the transaction
      // (a 3-second API call would hold the database connection for 3 seconds).
      const assistantMessage = await tx.message.create({
        data: {
          conversationId: data.conversationId,
          documentId: data.documentId,
          role: "assistant",
          content: "AI response placeholder (week 4)",
          promptTokens: 0,
          completionTokens: 0,
          costUsd: 0,
        },
      });

      await tx.conversation.update({ where: { id: data.conversationId }, data: { updatedAt: new Date() } });

      await tx.usageLog.create({
        data: {
          userId: data.userId,
          action: "chat",
          tokens: 0,
          costUsd: 0,
          metadata: { conversationId: data.conversationId, messageId: userMessage.id },
        },
      });

      return { userMessage, assistantMessage };
    });
  },
};
