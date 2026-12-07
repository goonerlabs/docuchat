import crypto from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { config } from "./config.js";

export interface TokenPayload {
  sub: string; // User ID
  tier: string; // "free", "pro" or "enterprise"
  // No roles in the token: the permissions come from the database on each request,
  // so a revoked role stops at once, not when the token expires.
  type: "access" | "refresh";
}

type TokenUser = { id: string; tier: string };

export function generateAccessToken(user: TokenUser): string {
  return jwt.sign(
    { sub: user.id, tier: user.tier, type: "access" },
    config.JWT_ACCESS_SECRET,
    { expiresIn: config.JWT_EXPIRES_IN as SignOptions["expiresIn"] },
  );
}

export function generateRefreshToken(user: TokenUser): string {
  return jwt.sign(
    { sub: user.id, tier: user.tier, type: "refresh" },
    config.JWT_REFRESH_SECRET,
    {
      expiresIn: config.REFRESH_TOKEN_EXPIRES_IN as SignOptions["expiresIn"],
      // A random ID. Without it, two logins in the same second make the same token,
      // and the second one breaks the unique rule on the stored hash.
      jwtid: crypto.randomUUID(),
    },
  );
}

// Secret rotation with no downtime: try the current secret, then the previous one (if set).
// Only a bad SIGNATURE tries the previous secret; an expired token stays expired.
export function verifyAccessToken(token: string): TokenPayload {
  try {
    return jwt.verify(token, config.JWT_ACCESS_SECRET) as TokenPayload;
  } catch (err) {
    const previous = config.JWT_ACCESS_SECRET_PREVIOUS;
    if (previous && err instanceof jwt.JsonWebTokenError && err.message === "invalid signature") {
      return jwt.verify(token, previous) as TokenPayload;
    }
    throw err;
  }
}

export function verifyRefreshToken(token: string): TokenPayload {
  return jwt.verify(token, config.JWT_REFRESH_SECRET) as TokenPayload;
}

// We store this hash, never the token. A copy of the database gives an attacker no usable token.
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// The time when a token stops (from its "exp" claim).
export function tokenExpiry(token: string): Date {
  const decoded = jwt.decode(token) as { exp?: number } | null;
  if (!decoded?.exp) throw new Error("The token has no exp claim");
  return new Date(decoded.exp * 1000);
}
