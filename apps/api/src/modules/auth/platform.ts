import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  AuthenticationError,
  AuthorizationError,
  ServiceUnavailableError,
} from "../../errors/app-error.js";

/**
 * Platform (global) authority is deliberately separate from workspace roles
 * (finding C-001): owning a workspace never grants control over global
 * emergency halts, global feature flags, or cross-workspace budget recovery.
 * Platform admins are configured server-side only, via
 * TRINITY_PLATFORM_ADMIN_USER_IDS (comma-separated user ids). Unset = nobody.
 */
export function platformAdminUserIds(
  env: Record<string, string | undefined> = process.env,
): ReadonlySet<string> {
  const raw = env.TRINITY_PLATFORM_ADMIN_USER_IDS ?? "";
  return new Set(
    raw
      .split(",")
      .map((v) => v.trim())
      .filter((v) => v.length > 0),
  );
}

export function isPlatformAdmin(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return platformAdminUserIds(env).has(userId.trim());
}

export function assertPlatformAdmin(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): void {
  if (!isPlatformAdmin(userId, env)) {
    throw new AuthorizationError(
      "Global/platform scope requires a server-configured platform admin; workspace ownership is not sufficient",
      "AUTHORIZATION_DENIED",
    );
  }
}

/**
 * Owner login (findings A-003/C-010). No hardcoded credentials: the owner
 * identity and a scrypt password hash come from the environment
 * (TRINITY_OWNER_EMAIL, TRINITY_OWNER_USER_ID, TRINITY_OWNER_PASSWORD_HASH).
 * If any is missing, login fails closed with 503 instead of issuing a token.
 * Hash format: scrypt$N$r$p$<salt base64>$<derived key base64> (64-byte key).
 */
export function hashOwnerPassword(password: string): string {
  if (password.length < 12) {
    throw new Error("Owner password must be at least 12 characters");
  }
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${key.toString("base64")}`;
}

function verifyScryptHash(password: string, encoded: string): boolean {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  // Bound parameters so a malformed/hostile env value cannot force huge work.
  if (
    !Number.isInteger(n) || n < 1024 || n > 65536 || (n & (n - 1)) !== 0 ||
    !Number.isInteger(r) || r < 1 || r > 16 ||
    !Number.isInteger(p) || p < 1 || p > 4
  ) {
    return false;
  }
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4] ?? "", "base64");
    expected = Buffer.from(parts[5] ?? "", "base64");
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 32 || expected.length > 128) return false;
  const actual = scryptSync(password, salt, expected.length, { N: n, r, p });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface OwnerLoginResult {
  userId: string;
  email: string;
}

export function verifyOwnerLogin(
  input: { email: string; password: string },
  env: Record<string, string | undefined> = process.env,
): OwnerLoginResult {
  const ownerEmail = env.TRINITY_OWNER_EMAIL?.trim().toLowerCase();
  const ownerUserId = env.TRINITY_OWNER_USER_ID?.trim();
  const passwordHash = env.TRINITY_OWNER_PASSWORD_HASH?.trim();
  if (!ownerEmail || !ownerUserId || !passwordHash) {
    throw new ServiceUnavailableError(
      "Owner login is not configured (TRINITY_OWNER_EMAIL / TRINITY_OWNER_USER_ID / TRINITY_OWNER_PASSWORD_HASH); failing closed",
    );
  }
  const emailOk = input.email.trim().toLowerCase() === ownerEmail;
  // Always run the KDF so wrong-email and wrong-password cost the same.
  const passwordOk = verifyScryptHash(input.password, passwordHash);
  if (!emailOk || !passwordOk) {
    throw new AuthenticationError("Invalid owner credentials", "AUTHENTICATION_INVALID");
  }
  return { userId: ownerUserId, email: ownerEmail };
}
