import type { NextFunction, Request, Response } from "express";
import { AppError, UnauthorizedError } from "../lib/errors.js";
import { requestContext } from "../lib/request-context.js";
import { verifyAccessToken } from "../lib/tokens.js";

// Always the first middleware on a protected route.
// After it, req.user is there and each next handler can trust it.
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    throw new UnauthorizedError("No token provided", "NO_TOKEN");
  }

  const token = header.slice("Bearer ".length).trim();

  try {
    const payload = verifyAccessToken(token);

    // A refresh token must not open an API route.
    if (payload.type !== "access") {
      throw new UnauthorizedError("Invalid token type", "INVALID_TOKEN_TYPE");
    }

    req.user = { id: payload.sub, tier: payload.tier };
    // From now on, each log line of this request also has the user ID.
    const ctx = requestContext.getStore();
    if (ctx) ctx.userId = payload.sub;
    next();
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof Error && err.name === "TokenExpiredError") {
      throw new UnauthorizedError("Token expired", "TOKEN_EXPIRED");
    }
    throw new UnauthorizedError("Invalid token", "INVALID_TOKEN");
  }
}
