import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";

// Zero-downtime rotation of the access secret. This file sets the old secret BEFORE it loads the
// config (each test file has its own modules).
const OLD = "old-access-secret-old-access-secret-0000";
process.env.JWT_ACCESS_SECRET_PREVIOUS = OLD;
const { config } = await import("../../src/lib/config.js");
const { verifyAccessToken, generateAccessToken } = await import("../../src/lib/tokens.js");

describe("access secret rotation", () => {
  it("a token from the new secret works", () => {
    expect(verifyAccessToken(generateAccessToken({ id: "u1", tier: "free" })).sub).toBe("u1");
  });

  it("a token signed with the PREVIOUS secret still works until it expires", () => {
    const old = jwt.sign({ sub: "u2", tier: "free", type: "access" }, OLD, { expiresIn: "15m" });
    expect(verifyAccessToken(old).sub).toBe("u2");
  });

  it("an expired token from the previous secret stays refused", () => {
    const old = jwt.sign({ sub: "u3", tier: "free", type: "access", exp: Math.floor(Date.now() / 1000) - 10 }, OLD);
    expect(() => verifyAccessToken(old)).toThrow();
  });

  it("a token with any other secret is refused", () => {
    const forged = jwt.sign({ sub: "u4", tier: "free", type: "access" }, "x".repeat(40));
    expect(() => verifyAccessToken(forged)).toThrow(/invalid signature/);
    expect(config.JWT_ACCESS_SECRET).not.toBe(OLD);
  });
});
