export interface Session {
  token: string;
  userId: string;
  /** Epoch milliseconds, from the server's expiresInSeconds at issue time. */
  expiresAtMs: number;
}

/** Refresh when less than this remains; the server issues 15-minute tokens and rotates on refresh. */
export const REFRESH_WINDOW_MS = 150_000;
/** Lock after this long in the background. */
export const LOCK_AFTER_BACKGROUND_MS = 60_000;

export function sessionFromIssue(input: { token: string; userId: string; expiresInSeconds: number }, nowMs: number): Session {
  return { token: input.token, userId: input.userId, expiresAtMs: nowMs + Math.max(0, input.expiresInSeconds) * 1000 };
}

export function isExpired(session: Session | null, nowMs: number): boolean {
  return session === null || nowMs >= session.expiresAtMs;
}

export function msRemaining(session: Session | null, nowMs: number): number {
  return session === null ? 0 : Math.max(0, session.expiresAtMs - nowMs);
}

export function shouldRefresh(session: Session | null, nowMs: number): boolean {
  if (isExpired(session, nowMs)) return false;
  return msRemaining(session, nowMs) <= REFRESH_WINDOW_MS;
}

export function shouldLock(backgroundedAtMs: number | null, nowMs: number): boolean {
  return backgroundedAtMs !== null && nowMs - backgroundedAtMs >= LOCK_AFTER_BACKGROUND_MS;
}

export function parseStoredSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Session>;
    if (typeof value.token !== "string" || !value.token) return null;
    if (typeof value.userId !== "string" || !value.userId) return null;
    if (typeof value.expiresAtMs !== "number" || !Number.isFinite(value.expiresAtMs)) return null;
    return { token: value.token, userId: value.userId, expiresAtMs: value.expiresAtMs };
  } catch {
    return null;
  }
}
