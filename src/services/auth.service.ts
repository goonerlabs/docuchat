import { AUTH_EVENTS } from "../events/auth.events.js";
import { ConflictError, UnauthorizedError } from "../lib/errors.js";
import { appEvents } from "../lib/events.js";
import { logger } from "../lib/logger.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../lib/password.js";
import {
  generateAccessToken,
  generateRefreshToken,
  hashToken,
  tokenExpiry,
  verifyRefreshToken,
  type TokenPayload,
} from "../lib/tokens.js";
import { rbacRepository } from "../repositories/rbac.repository.js";
import { refreshTokenRepository } from "../repositories/refresh-token.repository.js";
import { userRepository } from "../repositories/user.repository.js";

// Layer 3: business logic. No req, no res, no Prisma here.
// Input is plain data. Output is plain data. Database work goes through the repositories.

type UserRow = { id: string; name: string; email: string; tier: string };
export type PublicUser = UserRow & { roles: string[] };

function toPublicUser(user: UserRow, roles: string[]): PublicUser {
  // The password hash never leaves the service.
  return { id: user.id, name: user.name, email: user.email, tier: user.tier, roles };
}

// One message for an unknown email and for a wrong password.
// Two messages would tell an attacker which emails have an account.
const invalidCredentials = () => new UnauthorizedError("Invalid credentials", "INVALID_CREDENTIALS");

const emailTaken = () => new ConflictError("Email already registered", "EMAIL_TAKEN");

async function issueTokens(user: UserRow, deviceInfo?: string) {
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  return {
    accessToken,
    refreshToken,
    stored: {
      userId: user.id,
      token: hashToken(refreshToken),
      expiresAt: tokenExpiry(refreshToken),
      deviceInfo,
    },
  };
}

export async function register(data: { name: string; email: string; password: string }) {
  const existing = await userRepository.findByEmail(data.email);
  if (existing) throw emailTaken();

  const passwordHash = await hashPassword(data.password);
  // The user gets the default role ("member") in the same transaction.
  const user = await userRepository.createWithDefaultRole({ name: data.name, email: data.email, passwordHash });
  if (!user) throw emailTaken();

  // Emit and continue. The listeners do the side effects; register() does not wait for them.
  appEvents.emit(AUTH_EVENTS.USER_REGISTERED, { id: user.id, email: user.email, tier: user.tier });

  return toPublicUser(user, user.roles);
}

export async function login(data: { email: string; password: string; deviceInfo?: string; ip?: string }) {
  const user = await userRepository.findByEmail(data.email);

  if (!user || !user.isActive || user.deletedAt) {
    // Do the same slow work as for a real user, so the response time is the same.
    await verifyPassword(data.password, DUMMY_HASH);
    appEvents.emit(AUTH_EVENTS.LOGIN_FAILED, {
      email: data.email,
      deviceInfo: data.deviceInfo,
      ip: data.ip,
      reason: "user_not_found",
    });
    throw invalidCredentials();
  }

  const valid = await verifyPassword(data.password, user.passwordHash);
  if (!valid) {
    appEvents.emit(AUTH_EVENTS.LOGIN_FAILED, {
      email: data.email,
      deviceInfo: data.deviceInfo,
      ip: data.ip,
      reason: "wrong_password",
    });
    throw invalidCredentials();
  }

  const { accessToken, refreshToken, stored } = await issueTokens(user, data.deviceInfo);
  await refreshTokenRepository.create(stored);

  appEvents.emit(AUTH_EVENTS.USER_LOGGED_IN, { userId: user.id, deviceInfo: data.deviceInfo });

  const roles = await rbacRepository.findRoleNames(user.id);
  return { accessToken, refreshToken, user: toPublicUser(user, roles) };
}

export async function refresh(rawRefreshToken: string, deviceInfo?: string) {
  // 1. The signature and the expiry time.
  let payload: TokenPayload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new UnauthorizedError("Invalid refresh token", "INVALID_REFRESH_TOKEN");
  }
  if (payload.type !== "refresh") {
    throw new UnauthorizedError("Invalid token type", "INVALID_TOKEN_TYPE");
  }

  // 2. Is the token in the database? If not, it is revoked or used before.
  const oldHash = hashToken(rawRefreshToken);
  const stored = await refreshTokenRepository.findByHash(oldHash);
  if (!stored) {
    // A correctly signed token that we do not have: a thief or the real user used it before.
    // We cannot tell who, so we end all sessions of this user. The real user logs in again.
    await refreshTokenRepository.deleteAllForUser(payload.sub);
    logger.warn({ event: "auth:refresh-token-reuse", userId: payload.sub });
    throw new UnauthorizedError("Refresh token expired or revoked", "REFRESH_TOKEN_REVOKED");
  }
  if (stored.expiresAt < new Date()) {
    await refreshTokenRepository.deleteByHash(oldHash);
    throw new UnauthorizedError("Refresh token expired or revoked", "REFRESH_TOKEN_REVOKED");
  }

  // 3. The user. The tier comes from the database, not from the old token.
  const user = await userRepository.findById(payload.sub);
  if (!user || !user.isActive || user.deletedAt) {
    await refreshTokenRepository.deleteAllForUser(payload.sub);
    throw new UnauthorizedError("User not found or inactive", "USER_INACTIVE");
  }

  // 4. Rotation: the old token stops, a new one starts.
  const next = await issueTokens(user, deviceInfo ?? stored.deviceInfo ?? undefined);
  const rotated = await refreshTokenRepository.rotate(oldHash, next.stored);
  if (!rotated) {
    throw new UnauthorizedError("Refresh token expired or revoked", "REFRESH_TOKEN_REVOKED");
  }

  appEvents.emit(AUTH_EVENTS.TOKEN_REFRESHED, { userId: user.id });

  return { accessToken: next.accessToken, refreshToken: next.refreshToken };
}

export async function logout(rawRefreshToken: string) {
  const tokenHash = hashToken(rawRefreshToken);
  const stored = await refreshTokenRepository.findByHash(tokenHash);
  // No error if the token is not there: logout gives the same answer each time.
  await refreshTokenRepository.deleteByHash(tokenHash);
  appEvents.emit(AUTH_EVENTS.USER_LOGGED_OUT, { userId: stored?.userId });
}
