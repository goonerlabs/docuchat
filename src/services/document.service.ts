import { DOC_EVENTS } from "../events/document.events.js";
import { appEvents } from "../lib/events.js";
import type { Document } from "../generated/prisma/client.js";
import { NotFoundError } from "../lib/errors.js";
import { documentRepository, type DocumentListFilter } from "../repositories/document.repository.js";
import { getDocumentProgress, queueDocumentForProcessing } from "../queues/document.queue.js";

// The Document aggregate: the document is the root, the chunks belong to it.
// There is no ChunkService: each chunk operation goes through this service.

type Actor = { id: string; permissions: Set<string> };

// "users:manage" (admin) can see each document. All other users see only their own.
const seesAll = (actor: Actor) => actor.permissions.has("users:manage");

function slugFilename(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "document";
}

// Ownership check. For a document of another user we say 404, NOT 403:
// 403 tells an attacker "this ID exists". 404 tells nothing.
async function findOwned(documentId: string, actor: Actor) {
  // Through the cache: the status poll and the reads of one document are frequent.
  // The ownership check runs on the cached row too: the cache never skips the access rule.
  const doc = await documentRepository.findActiveByIdCached(documentId);
  if (!doc || (doc.userId !== actor.id && !seesAll(actor))) {
    throw new NotFoundError("Document not found");
  }
  return doc;
}

// The work goes to the queue. The request does not wait for it (202 Accepted).
// If Redis is down, the document must not stay "pending" for ever: mark it "failed" and say 503.
async function queueProcessing(doc: { id: string; userId: string }) {
  try {
    return await queueDocumentForProcessing(doc.id, doc.userId);
  } catch (err) {
    await documentRepository.setStatus(doc.id, "failed", "Could not queue the document for processing");
    throw err;
  }
}

type NewDocument = {
  userId: string;
  title: string;
  content: string;
  /** The webhook event that sends the document. The same event always gives the same document. */
  sourceEventId?: string;
};

export async function createDocument(data: NewDocument) {
  const known = data.sourceEventId ? await documentRepository.findBySourceEvent(data.sourceEventId) : null;
  if (known) return continueDocument(known);

  const doc = await documentRepository.create({
    ...data,
    filename: slugFilename(data.title),
    fileSizeBytes: Buffer.byteLength(data.content, "utf8"),
  });
  const jobId = await queueProcessing(doc);
  appEvents.emit(DOC_EVENTS.CREATED, {
    userId: doc.userId,
    documentId: doc.id,
    title: doc.title,
    fileSizeBytes: doc.fileSizeBytes,
  });
  return { document: toSummary(doc), jobId };
}

// The event stopped after the insert (a crash, or Redis was down). Complete the work of the first attempt.
async function continueDocument(doc: Document) {
  if (doc.deletedAt || doc.status === "ready" || doc.status === "processing") return { document: toSummary(doc), jobId: undefined };
  const pending = doc.status === "pending" ? doc : await documentRepository.setStatus(doc.id, "pending");
  return { document: toSummary(pending), jobId: await queueProcessing(pending) };
}

export async function listDocuments(actor: Actor, filter: Omit<DocumentListFilter, "userId">) {
  return documentRepository.list({ ...filter, userId: seesAll(actor) ? undefined : actor.id });
}

export async function getDocument(documentId: string, actor: Actor) {
  const doc = await findOwned(documentId, actor);
  return { ...toSummary(doc), content: doc.content, error: doc.error };
}

export async function getProcessingStatus(documentId: string, actor: Actor) {
  const doc = await findOwned(documentId, actor);
  // The progress is on the job in Redis, not in the database.
  const isOpen = doc.status === "pending" || doc.status === "processing";
  const progress = isOpen ? await getDocumentProgress(doc.id) : null;
  return { status: doc.status, chunkCount: doc.chunkCount, error: doc.error, progress };
}

export async function updateDocument(documentId: string, actor: Actor, data: { title: string }) {
  await findOwned(documentId, actor);
  return documentRepository.updateTitle(documentId, data.title);
}

export async function deleteDocument(documentId: string, actor: Actor) {
  const doc = await findOwned(documentId, actor);
  await documentRepository.softDelete(doc.id, actor.id);
  appEvents.emit(DOC_EVENTS.DELETED, { deletedBy: actor.id, documentId: doc.id, title: doc.title });
}

export async function restoreDocument(documentId: string, actor: Actor) {
  const doc = await documentRepository.findById(documentId);
  if (!doc || !doc.deletedAt || (doc.userId !== actor.id && !seesAll(actor))) {
    throw new NotFoundError("Deleted document not found");
  }
  const restored = await documentRepository.restore(doc.id);
  // Deleted before the worker came to it: the worker skipped it, so it needs a new job.
  if (restored.status === "pending") await queueProcessing(doc);
  appEvents.emit(DOC_EVENTS.RESTORED, { restoredBy: actor.id, documentId: doc.id });
  return restored;
}

function toSummary(doc: {
  id: string;
  title: string;
  filename: string;
  status: string;
  chunkCount: number;
  fileSizeBytes: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: doc.id,
    title: doc.title,
    filename: doc.filename,
    status: doc.status,
    chunkCount: doc.chunkCount,
    fileSizeBytes: doc.fileSizeBytes,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
