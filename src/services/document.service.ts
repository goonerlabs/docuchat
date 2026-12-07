import { DOC_EVENTS } from "../events/document.events.js";
import { appEvents } from "../lib/events.js";
import { NotFoundError, ServiceUnavailableError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { documentRepository, type DocumentListFilter } from "../repositories/document.repository.js";
import { getDocumentQueue, queueDocumentForProcessing } from "../queues/document.queue.js";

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

export async function createDocument(data: { userId: string; title: string; content: string }) {
  const doc = await documentRepository.create({
    userId: data.userId,
    title: data.title,
    filename: slugFilename(data.title),
    content: data.content,
    fileSizeBytes: Buffer.byteLength(data.content, "utf8"),
  });

  // The work goes to the queue. The request does not wait for it (202 Accepted).
  // If Redis is down, the document must not stay "pending" for ever: mark it "failed" and say 503.
  try {
    const jobId = await queueDocumentForProcessing(doc.id, data.userId);
    appEvents.emit(DOC_EVENTS.CREATED, {
      userId: data.userId,
      documentId: doc.id,
      title: doc.title,
      fileSizeBytes: doc.fileSizeBytes,
    });
    return { document: toSummary(doc), jobId };
  } catch (err) {
    logger.error({ event: "queue:add-failed", documentId: doc.id, err });
    await documentRepository.setStatus(doc.id, "failed", "Could not queue the document for processing");
    throw new ServiceUnavailableError("Document processing is not available. Try again later.", "QUEUE_UNAVAILABLE");
  }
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
  // The progress (10 %, 40 %, 100 %) is on the job in Redis, not in the database.
  let progress: number | object | null = null;
  if (doc.status === "pending" || doc.status === "processing") {
    const job = await getDocumentQueue().getJob(`document-${doc.id}`);
    progress = (job?.progress as number | object | undefined) ?? null;
  }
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
