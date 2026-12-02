import { z } from "zod";

// Our IDs are CUIDs (Prisma @default(cuid())), not UUIDs. The lesson checks .uuid();
// the idea is the same: a bad ID in the URL gives a clean 400, not a database error (500).
export const idParam = z.cuid("Invalid ID");

// Query values arrive as STRINGS ("2", not 2). z.coerce changes them to numbers first.
// Without coerce, z.number() refuses "2".
export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
