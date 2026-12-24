import type { Document, Prisma } from "../generated/prisma/client.js";
import { CACHE_TTL, cacheDel, cacheGetOrSet, cacheKeys } from "../lib/cache.js";
import { prisma } from "../lib/prisma.js";

// JSON has no Date type. After a read from the cache, make the Date fields Dates again.
function reviveDocument(doc: Document): Document {
  return {
    ...doc,
    createdAt: new Date(doc.createdAt),
    updatedAt: new Date(doc.updatedAt),
    deletedAt: doc.deletedAt ? new Date(doc.deletedAt) : null,
  };
}

// The cache of ONE document (doc:{id}) lives in the repository, next to the writes. Each write
// below deletes it. The worker (maybe in another process) changes the status with these same
// functions, so no write can forget the invalidation.
const invalidate = (id: string) => cacheDel(cacheKeys.document(id));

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
  async create(data: { userId: string; title: string; filename: string; content: string; fileSizeBytes: number; sourceEventId?: string }) {
    return prisma.document.create({ data: { ...data, status: "pending" } });
  },

  // A soft-deleted document is "not found" for each normal query.
  async findActiveById(id: string) {
    return prisma.document.findFirst({ where: { id, deletedAt: null } });
  },

  // The same as findActiveById, through the cache (cache-aside, 10 minutes).
  // A "not found" is not cached: the next request asks the database again.
  async findActiveByIdCached(id: string) {
    return cacheGetOrSet<Document | null>(
      cacheKeys.document(id),
      CACHE_TTL.DOCUMENT,
      () => documentRepository.findActiveById(id),
      { revive: (doc) => doc && reviveDocument(doc) },
    );
  },

  async findById(id: string) {
    return prisma.document.findUnique({ where: { id } });
  },

  async findBySourceEvent(sourceEventId: string) {
    return prisma.document.findUnique({ where: { sourceEventId } });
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
    const doc = await prisma.document.update({ where: { id }, data: { title }, select: listSelect });
    await invalidate(id);
    return doc;
  },

  // Soft delete: the row and its chunks stay. Every query filters on deletedAt = null.
  async softDelete(id: string, deletedBy: string) {
    const doc = await prisma.document.update({ where: { id }, data: { deletedAt: new Date(), deletedBy } });
    await invalidate(id);
    return doc;
  },

  async restore(id: string) {
    const doc = await prisma.document.update({ where: { id }, data: { deletedAt: null, deletedBy: null }, select: listSelect });
    await invalidate(id);
    return doc;
  },

  async setStatus(id: string, status: string, error: string | null = null) {
    const doc = await prisma.document.update({ where: { id }, data: { status, error } });
    await invalidate(id);
    return doc;
  },

  // The chunks and the "ready" status in ONE transaction.
  // The delete first makes the job IDEMPOTENT: a retry replaces the chunks, it does not add copies.
  async replaceChunks(documentId: string, chunks: { content: string; tokenCount: number }[]) {
    const doc = await prisma.$transaction(async (tx) => {
      await tx.chunk.deleteMany({ where: { documentId } });
      await tx.chunk.createMany({
        data: chunks.map((c, index) => ({ documentId, index, content: c.content, tokenCount: c.tokenCount })),
      });
      return tx.document.update({
        where: { id: documentId },
        data: { status: "ready", chunkCount: chunks.length, error: null },
      });
    });
    // AFTER the commit: a delete before the commit lets a reader cache the old row again.
    await invalidate(documentId);
    return doc;
  },
};
