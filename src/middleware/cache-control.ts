import type { NextFunction, Request, Response } from "express";

// HTTP caching (week 4 day 1, lesson 1.4): tell the client and each proxy what they may keep.
//
// - no-store:          keep NOTHING, not even in the browser. For tokens and passwords (/auth).
// - private, no-cache: the browser may keep a copy, but must ask us first ("revalidate").
//                      It sends If-None-Match with the ETag; if nothing changed we answer
//                      304 Not Modified with no body. "private": a shared proxy or CDN must not
//                      keep it, because each answer belongs to one user.
// Vary: Authorization  a cached answer for one token is never used for another token.
//
// The ETag itself: Express makes it for each GET answer (a hash of the body) and answers 304
// when If-None-Match matches (req.fresh). The lesson writes its own conditionalGet middleware;
// it does the same work again and compares the header with "===", which fails for a list of
// ETags or a weak ETag. We use the tested Express code.

export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  next();
}

export function privateRevalidate(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "private, no-cache");
  res.vary("Authorization");
  next();
}
