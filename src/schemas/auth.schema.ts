import { z } from "zod";
import { safeText } from "../lib/sanitize.js";

// Each schema has the shape { body?, query?, params? } (see middleware/validate.ts).

// One email is one account: "John@Test.com " and "john@test.com" are the same.
const email = z.string().trim().toLowerCase().pipe(z.email("Must be a valid email"));

export const registerSchema = z.object({
  body: z.object({
    // safeText: the HTML tags are removed BEFORE the length check (week 4 day 3).
    name: safeText(100, "Name is required"),
    email,
    // bcrypt uses only the first 72 bytes of a password, so longer ones are refused.
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(72, "Password cannot exceed 72 characters")
      .regex(/[A-Z]/, "Must contain an uppercase letter")
      .regex(/[0-9]/, "Must contain a number"),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email,
    password: z.string().min(1, "Password is required").max(72),
  }),
});

export const refreshTokenSchema = z.object({
  body: z.object({
    refreshToken: z.string().min(1, "Refresh token is required"),
  }),
});
