import { beforeEach, describe, expect, it, vi } from "vitest";

// UNIT tests: the business logic ALONE. The boundaries (repositories = the database, the events)
// are mocks, so a failure here means the LOGIC is wrong, not that the database is down.
vi.mock("../../src/repositories/user.repository.js", () => ({
  userRepository: { findByEmail: vi.fn(), createWithDefaultRole: vi.fn(), findById: vi.fn() },
}));
vi.mock("../../src/repositories/refresh-token.repository.js", () => ({
  refreshTokenRepository: { create: vi.fn(), findByHash: vi.fn(), rotate: vi.fn(), deleteByHash: vi.fn(), deleteAllForUser: vi.fn() },
}));
vi.mock("../../src/repositories/rbac.repository.js", () => ({
  rbacRepository: { findRoleNames: vi.fn().mockResolvedValue(["member"]) },
}));
vi.mock("../../src/lib/events.js", () => ({ appEvents: { emit: vi.fn(), on: vi.fn() }, safeListener: vi.fn() }));

const { userRepository } = await import("../../src/repositories/user.repository.js");
const { refreshTokenRepository } = await import("../../src/repositories/refresh-token.repository.js");
const authService = await import("../../src/services/auth.service.js");
const { hashPassword } = await import("../../src/lib/password.js");
const { ConflictError, UnauthorizedError } = await import("../../src/lib/errors.js");

const mocked = vi.mocked;
beforeEach(() => vi.clearAllMocks());

describe("auth.service.register", () => {
  it("stores a bcrypt hash, never the password, and returns no hash", async () => {
    mocked(userRepository.findByEmail).mockResolvedValue(null);
    mocked(userRepository.createWithDefaultRole).mockImplementation(async (d) => ({
      id: "u1",
      name: d.name,
      email: d.email,
      passwordHash: d.passwordHash,
      tier: "free",
      roles: ["member"],
    }) as never);

    const result = await authService.register({ name: "A", email: "a@example.com", password: "SecurePass1" });

    const stored = mocked(userRepository.createWithDefaultRole).mock.calls[0]![0];
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(stored).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("passwordHash");
    expect(result.roles).toEqual(["member"]);
  });

  it("throws ConflictError (409) for an email that exists", async () => {
    mocked(userRepository.findByEmail).mockResolvedValue({ id: "x" } as never);
    await expect(authService.register({ name: "A", email: "a@example.com", password: "SecurePass1" })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(userRepository.createWithDefaultRole).not.toHaveBeenCalled();
  });
});

describe("auth.service.login", () => {
  it("returns two tokens for the correct password", async () => {
    mocked(userRepository.findByEmail).mockResolvedValue({
      id: "u1",
      name: "A",
      email: "a@example.com",
      tier: "free",
      isActive: true,
      deletedAt: null,
      passwordHash: await hashPassword("SecurePass1"),
    } as never);
    const result = await authService.login({ email: "a@example.com", password: "SecurePass1" });
    expect(result.accessToken).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
    expect(refreshTokenRepository.create).toHaveBeenCalledOnce();
  });

  it("gives the SAME error for a wrong password and an unknown email (no user enumeration)", async () => {
    mocked(userRepository.findByEmail).mockResolvedValueOnce({
      id: "u1",
      isActive: true,
      deletedAt: null,
      passwordHash: await hashPassword("RealPassword1"),
    } as never);
    const wrong = await authService.login({ email: "a@example.com", password: "Wrong1" }).catch((e) => e);

    mocked(userRepository.findByEmail).mockResolvedValueOnce(null);
    const unknown = await authService.login({ email: "b@example.com", password: "Wrong1" }).catch((e) => e);

    expect(wrong).toBeInstanceOf(UnauthorizedError);
    expect(unknown).toBeInstanceOf(UnauthorizedError);
    expect(wrong.message).toBe(unknown.message);
    expect(wrong.code).toBe(unknown.code);
  });
});
