import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ServiceUnavailableError, UnauthorizedError } from "../lib/errors.js";

// Anybody on the internet can POST to /webhooks/... . The provider signs each body with HMAC-SHA256
// and a secret that only the provider and we know. We compute the same HMAC and compare.
//
// Two rules:
// 1. Use the RAW bytes of the body. JSON.parse + JSON.stringify can change the spaces or the key
//    order, so the HMAC would be different. (app.ts mounts express.raw() for /webhooks.)
// 2. Compare with crypto.timingSafeEqual, not ===. "===" stops at the first different character,
//    and the time difference lets an attacker find the signature one character at a time.
export function verifyWebhookSignature(getSecret: () => string | undefined, headerName: string) {
  const header = headerName.toLowerCase();

  return (req: Request, _res: Response, next: NextFunction) => {
    const secret = getSecret();
    // No secret configured = we cannot check anything. Refuse ALL webhooks (fail closed).
    if (!secret) throw new ServiceUnavailableError("Webhooks are not configured", "WEBHOOKS_DISABLED");

    const signature = req.headers[header];
    if (typeof signature !== "string" || signature.length === 0) {
      throw new UnauthorizedError("Missing signature header", "MISSING_SIGNATURE");
    }
    if (!Buffer.isBuffer(req.body)) {
      // A wiring bug (express.json ran first). A 500 is correct: it is our fault, not the sender's.
      throw new Error("The webhook body is not raw bytes. Mount express.raw() before express.json().");
    }

    const expected = crypto.createHmac("sha256", secret).update(req.body).digest();
    const provided = Buffer.from(signature.replace(/^sha256=/, ""), "hex");

    // timingSafeEqual throws on two different lengths, so check the length first.
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      throw new UnauthorizedError("Invalid signature", "INVALID_SIGNATURE");
    }

    req.rawBody = req.body;
    next();
  };
}

// For tests and for a sender: the signature of a body.
export function signWebhookBody(body: string | Buffer, secret: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}
