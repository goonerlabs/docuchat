import { appEvents, safeListener } from "../lib/events.js";
import { logger } from "../lib/logger.js";
import { usageLogRepository } from "../repositories/usage-log.repository.js";

// The audit trail for documents. The service only says "this happened"; the listener writes the log.
// So the document service has no audit code, and a failed log write never stops an upload.
export const DOC_EVENTS = {
  CREATED: "doc:created",
  PROCESSED: "doc:processed",
  DELETED: "doc:deleted",
  RESTORED: "doc:restored",
} as const;

appEvents.on(
  DOC_EVENTS.CREATED,
  safeListener<{ userId: string; documentId: string; title: string; fileSizeBytes: number }>("audit-doc-created", async (d) => {
    await usageLogRepository.create({
      userId: d.userId,
      action: "document_created",
      metadata: { documentId: d.documentId, title: d.title, fileSizeBytes: d.fileSizeBytes },
    });
  }),
);

appEvents.on(
  DOC_EVENTS.PROCESSED,
  safeListener<{ userId: string; documentId: string; chunkCount: number; durationMs: number }>("audit-doc-processed", async (d) => {
    await usageLogRepository.create({
      userId: d.userId,
      action: "document_processed",
      metadata: { documentId: d.documentId, chunkCount: d.chunkCount, durationMs: d.durationMs },
    });
  }),
);

appEvents.on(
  DOC_EVENTS.DELETED,
  safeListener<{ deletedBy: string; documentId: string; title: string }>("audit-doc-deleted", async (d) => {
    await usageLogRepository.create({
      userId: d.deletedBy,
      action: "document_deleted",
      metadata: { documentId: d.documentId, title: d.title, deletedAt: new Date().toISOString() },
    });
  }),
);

appEvents.on(
  DOC_EVENTS.RESTORED,
  safeListener<{ restoredBy: string; documentId: string }>("audit-doc-restored", (d) => {
    logger.info({ event: DOC_EVENTS.RESTORED, ...d });
  }),
);
