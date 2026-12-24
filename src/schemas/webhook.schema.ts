import { z } from "zod";
import { safeText } from "../lib/sanitize.js";

// A signed body is from the provider, but we still check its SHAPE before we use it.
export const webhookEventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(200),
  data: z.record(z.string(), z.unknown()).default({}),
});

export type WebhookEventInput = z.infer<typeof webhookEventSchema>;

// The data of the example event "document.imported".
export const documentImportedSchema = z.object({
  userId: z.cuid(),
  title: safeText(500), // the same rule as an upload
  content: z.string().min(1).max(1_000_000),
});
