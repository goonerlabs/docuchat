import { z } from "zod";
import { safeText } from "../lib/sanitize.js";
import { idParam, pagination } from "./common.schema.js";

export const createConversationSchema = z.object({
  body: z.object({
    title: safeText(200).optional(),
    documentId: idParam.optional(),
  }),
});

export const listConversationsSchema = z.object({
  query: z.object({ ...pagination }),
});

export const conversationParamsSchema = z.object({
  params: z.object({ id: idParam }),
  query: z.object({ ...pagination, limit: z.coerce.number().int().min(1).max(200).default(50) }),
});

// Params AND body in one pass: a bad ID and an empty message give two errors in one answer.
export const sendMessageSchema = z.object({
  params: z.object({ id: idParam }),
  body: z.object({
    content: z.string().trim().min(1, "Message cannot be empty").max(10_000, "Message too long"),
    documentId: idParam.optional(),
  }),
});
