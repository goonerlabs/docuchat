import { z } from "zod";
import { safeText } from "../lib/sanitize.js";
import { idParam, pagination } from "./common.schema.js";

export const DOCUMENT_STATUSES = ["pending", "processing", "ready", "failed"] as const;

export const createDocumentSchema = z.object({
  body: z.object({
    // The title is shown in HTML later: no tags. "<script>x</script>Report" is stored as "Report".
    title: safeText(500, "Title is required"),
    // The text of the document is NOT stripped: it is DATA (it can be a page about HTML or code,
    // or say "a < b"). It is never put into a page as HTML; the frontend shows it as text.
    // File upload (multipart) comes with the ingestion lesson.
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
    .object({ title: safeText(500, "Title is required") })
    .strict(),
});
