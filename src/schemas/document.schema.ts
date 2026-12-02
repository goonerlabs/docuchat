import { z } from "zod";
import { idParam, pagination } from "./common.schema.js";

export const DOCUMENT_STATUSES = ["pending", "processing", "ready", "failed"] as const;

export const createDocumentSchema = z.object({
  body: z.object({
    title: z.string().trim().min(1, "Title is required").max(500),
    // The text of the document. File upload (multipart) comes with the ingestion lesson.
    content: z.string().min(1, "Content is required").max(1_000_000, "Content is too long"),
  }),
});

export const listDocumentsSchema = z.object({
  query: z.object({
    ...pagination,
    status: z.enum(DOCUMENT_STATUSES).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    sortBy: z.enum(["createdAt", "title", "chunkCount"]).default("createdAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  }),
});

export const documentParamsSchema = z.object({
  params: z.object({ id: idParam }),
});

// PATCH = a partial update: only the fields in the body change.
export const updateDocumentSchema = z.object({
  params: z.object({ id: idParam }),
  body: z
    .object({ title: z.string().trim().min(1).max(500) })
    .strict(),
});
