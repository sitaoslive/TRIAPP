import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { AuthPrincipalSchema, type AuthPrincipal } from "@triapp/contracts";
import { AuthenticationError, ValidationError } from "../../errors/app-error.js";

export interface TokenServiceConfig {
  secret: string | undefined;
  issuer: string;
  audience: string;
}

interface JwtHeader {
  alg: string;
  typ: string;
}

interface JwtPayload {
  sub: string;
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64url");
}

function base64UrlDecodeToString(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

/** C-021: HttpOnly session cookie (web). Bearer remains for Android/API. */
export const SESSION_COOKIE_NAME = "tri_session";

/** Owner daily-use session: 8 hours; client auto-refreshes before expiry. */
export const OWNER_SESSION_TTL_SECONDS = 8 * 60 * 60;

export function buildSessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly", "SameSite=Strict", "Path=/", `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearSessionCookie(secure: boolean): string {
  return buildSessionCookie("", 0, secure);
}

export function sessionCookieFromHeader(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === SESSION_COOKIE_NAME) {
      const value = decodeURIComponent(part.slice(eq + 1).trim());
      return value || null;
    }
  }
  return null;
}

export class AuthTokenService {
  private readonly secret: string | undefined;
  /**
   * C-021 revocation denylist (jti -> exp). Single-instance scope, labeled
   * as such: logout/refresh rotation revokes on this instance immediately;
   * multi-instance deployments need a shared store before claiming global
   * revocation. Entries are pruned at expiry.
   */
  private readonly revokedJti = new Map<string, number>();
  private readonly issuer: string;
  private readonly audience: string;

  public constructor(config: TokenServiceConfig) {
    this.secret = config.secret;
    this.issuer = config.issuer;
    this.audience = config.audience;
  }

  private requireSecret(): string {
    if (!this.secret || this.secret.length < 32) {
      throw new AuthenticationError(
        "Authentication token verification secret is not configured",
        "AUTHENTICATION_INVALID",
      );
    }
    return this.secret;
  }

  public signToken(userId: string, ttlSeconds = OWNER_SESSION_TTL_SECONDS, nowEpochSec = Math.floor(Date.now() / 1000)): string {
    if (!userId.trim()) {
      throw new ValidationError("userId is required to issue a token");
    }
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > 86400) {
      throw new ValidationError("ttlSeconds must be an integer between 1 and 86400");
    }

    const secret = this.requireSecret();
    const header: JwtHeader = { alg: "HS256", typ: "JWT" };
    const payload: JwtPayload = {
      sub: userId.trim(),
      jti: randomUUID(),
      iss: this.issuer,
      aud: this.audience,
      iat: nowEpochSec,
      exp: nowEpochSec + ttlSeconds,
    };

    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = createHmac("sha256", secret).update(signingInput).digest();
    return `${signingInput}.${base64UrlEncode(signature)}`;
  }

  public verifyToken(token: string, nowEpochSec = Math.floor(Date.now() / 1000)): AuthPrincipal {
    const secret = this.requireSecret();
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new AuthenticationError("Malformed bearer token", "AUTHENTICATION_INVALID");
    }

    const [encodedHeader, encodedPayload, encodedSig] = parts;
    if (!encodedHeader || !encodedPayload || !encodedSig) {
      throw new AuthenticationError("Malformed bearer token segments", "AUTHENTICATION_INVALID");
    }

    let header: JwtHeader;
    let payload: JwtPayload;
    try {
      header = JSON.parse(base64UrlDecodeToString(encodedHeader)) as JwtHeader;
      payload = JSON.parse(base64UrlDecodeToString(encodedPayload)) as JwtPayload;
    } catch {
      throw new AuthenticationError("Invalid token encoding", "AUTHENTICATION_INVALID");
    }

    if (header.alg !== "HS256" || header.typ !== "JWT") {
      throw new AuthenticationError("Unsupported token algorithm", "AUTHENTICATION_INVALID");
    }

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const expectedSig = createHmac("sha256", secret).update(signingInput).digest();
    const providedSig = Buffer.from(encodedSig, "base64url");

    if (
      providedSig.length !== expectedSig.length ||
      !timingSafeEqual(providedSig, expectedSig)
    ) {
      throw new AuthenticationError("Invalid token signature", "AUTHENTICATION_INVALID");
    }

    if (payload.iss !== this.issuer || payload.aud !== this.audience) {
      throw new AuthenticationError("Token issuer or audience mismatch", "AUTHENTICATION_INVALID");
    }

    if (typeof payload.exp !== "number" || payload.exp <= nowEpochSec) {
      throw new AuthenticationError("Token has expired", "AUTHENTICATION_INVALID");
    }

    this.pruneRevoked(nowEpochSec);
    if (typeof payload.jti === "string" && this.revokedJti.has(payload.jti)) {
      throw new AuthenticationError("Token has been revoked (logout/refresh rotation)", "AUTHENTICATION_INVALID");
    }
    if (typeof payload.iat !== "number" || payload.iat > nowEpochSec + 60) {
      throw new AuthenticationError("Token issued-at timestamp is invalid", "AUTHENTICATION_INVALID");
    }

    const parsed = AuthPrincipalSchema.safeParse({
      userId: payload.sub,
      tokenId: payload.jti,
      issuer: payload.iss,
      audience: payload.aud,
      issuedAt: payload.iat,
      expiresAt: payload.exp,
    });

    if (!parsed.success) {
      throw new AuthenticationError("Token claims failed validation", "AUTHENTICATION_INVALID");
    }

    return parsed.data;
  }

  private pruneRevoked(nowEpochSec: number): void {
    for (const [jti, exp] of this.revokedJti) {
      if (exp <= nowEpochSec) this.revokedJti.delete(jti);
    }
  }

  /** C-021 logout: revoke this token's jti until its natural expiry. */
  public revokePrincipal(principal: AuthPrincipal): void {
    this.revokedJti.set(principal.tokenId, principal.expiresAt);
  }

  public isRevoked(tokenId: string): boolean {
    return this.revokedJti.has(tokenId);
  }

  /**
   * C-021 refresh with rotation: a still-valid token is exchanged for a new
   * one and the old jti is revoked, so a leaked pre-refresh token dies.
   * Expired tokens cannot refresh (fail-closed; log in again).
   */
  public refreshToken(
    token: string, ttlSeconds = OWNER_SESSION_TTL_SECONDS, nowEpochSec = Math.floor(Date.now() / 1000),
  ): { token: string; principal: AuthPrincipal; expiresInSeconds: number } {
    const principal = this.verifyToken(token, nowEpochSec);
    const next = this.signToken(principal.userId, ttlSeconds, nowEpochSec);
    this.revokePrincipal(principal);
    return {
      token: next,
      principal: this.verifyToken(next, nowEpochSec),
      expiresInSeconds: ttlSeconds,
    };
  }

  /** Bearer first; HttpOnly session cookie as the web fallback (C-021). */
  public tokenFromRequest(req: IncomingMessage): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      if (token) return token;
    }
    return sessionCookieFromHeader(
      typeof req.headers.cookie === "string" ? req.headers.cookie : undefined,
    );
  }

  public authenticateRequest(
    req: IncomingMessage,
    nowEpochSec = Math.floor(Date.now() / 1000),
  ): AuthPrincipal {
    const token = this.tokenFromRequest(req);
    if (!token) {
      throw new AuthenticationError(
        "Missing bearer credential or session cookie", "AUTHENTICATION_REQUIRED",
      );
    }
    return this.verifyToken(token, nowEpochSec);
  }
}
