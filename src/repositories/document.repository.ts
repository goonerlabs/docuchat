import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

export type DocumentListFilter = {
  userId?: string; // undefined = all users (only for a user with "users:manage")
  status?: string;
  search?: string;
  sortBy: "createdAt" | "title" | "chunkCount";
  sortOrder: "asc" | "desc";
  page: number;
  limit: number;
};

// The fields for a list: NOT the content (it can be 1 MB for each document).
const listSelect = {
  id: true,
  title: true,
  filename: true,
  status: true,
  chunkCount: true,
  fileSizeBytes: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DocumentSelect;

export const documentRepository = {
  async create(data: { userId: string; title: string; filename: string; content: string; fileSizeBytes: number }) {
    return prisma.document.create({ data: { ...data, status: "pending" } });
  },

  // A soft-deleted document is "not found" for each normal query.
  async findActiveById(id: string) {
    return prisma.document.findFirst({ where: { id, deletedAt: null } });
  },

  async findById(id: string) {
    return prisma.document.findUnique({ where: { id } });
  },

  async list(f: DocumentListFilter) {
    // The WHERE is made from the filters that the client sent. No filter = no condition.
    const where: Prisma.DocumentWhereInput = { deletedAt: null };
    if (f.userId) where.userId = f.userId;
    if (f.status) where.status = f.status;
    if (f.search) {
      // The lesson sets where.title and then where.description: the second line does not
      // REPLACE the first, it adds an AND, and Document has no description. A search in the
      // title or the filename needs OR.
      where.OR = [
        { title: { contains: f.search, mode: "insensitive" } },
        { filename: { contains: f.search, mode: "insensitive" } },
      ];
    }

    // The page and the total in PARALLEL (Promise.all): two queries, one wait.
    const [items, total] = await Promise.all([
      prisma.document.findMany({
        where,
        // A second sort key (id) makes the order stable when two rows have the same value.
        orderBy: [{ [f.sortBy]: f.sortOrder }, { id: "asc" }],
        skip: (f.page - 1) * f.limit,
        take: f.limit,
        select: listSelect,
      }),
      prisma.document.count({ where }),
    ]);
    return { items, total };
  },

  async updateTitle(id: string, title: string) {
    return prisma.document.update({ where: { id }, data: { title }, select: listSelect });
  },

  // Soft delete: the row and its chunks stay. Every query filters on deletedAt = null.
  async softDelete(id: string, deletedBy: string) {
    return prisma.document.update({ where: { id }, data: { deletedAt: new Date(), deletedBy } });
  },

  async restore(id: string) {
    return prisma.document.update({ where: { id }, data: { deletedAt: null, deletedBy: null }, select: listSelect });
  },

  async setStatus(id: string, status: string, error: string | null = null) {
    return prisma.document.update({ where: { id }, data: { status, error } });
  },

  // The chunks and the "ready" status in ONE transaction.
  // The delete first makes the job IDEMPOTENT: a retry replaces the chunks, it does not add copies.
  async replaceChunks(documentId: string, chunks: { content: string; tokenCount: number }[]) {
    return prisma.$transaction(async (tx) => {
      await tx.chunk.deleteMany({ where: { documentId } });
      await tx.chunk.createMany({
        data: chunks.map((c, index) => ({ documentId, index, content: c.content, tokenCount: c.tokenCount })),
      });
      return tx.document.update({
        where: { id: documentId },
        data: { status: "ready", chunkCount: chunks.length, error: null },
      });
    });
  },
};
