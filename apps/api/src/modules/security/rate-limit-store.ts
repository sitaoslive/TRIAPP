/**
 * A-019/C-023 shared rate-limit store interface.
 * The default InMemoryRateLimitStore is honest about its scope: it limits
 * per process instance only. Multi-instance deployments must inject a
 * shared store (e.g. Redis/Postgres-backed) implementing this interface;
 * until then the limit is NOT consistent across instances and docs say so.
 */
export interface RateLimitDecision {
  allowed: boolean;
  count: number;
  limit: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

export interface RateLimitStore {
  readonly scope: "single_instance" | "shared";
  hit(key: string, limit: number, windowMs: number, nowMs?: number): Promise<RateLimitDecision>;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  public readonly scope = "single_instance" as const;
  private readonly windows = new Map<string, { count: number; resetAtMs: number }>();
  private readonly maxKeys: number;

  public constructor(maxKeys = 10_000) {
    this.maxKeys = Math.max(100, maxKeys);
  }

  public async hit(
    key: string, limit: number, windowMs: number, nowMs: number = Date.now(),
  ): Promise<RateLimitDecision> {
    if (this.windows.size > this.maxKeys) {
      for (const [k, w] of this.windows) {
        if (nowMs >= w.resetAtMs) this.windows.delete(k);
        if (this.windows.size <= this.maxKeys) break;
      }
      for (const k of this.windows.keys()) {
        if (this.windows.size <= this.maxKeys) break;
        this.windows.delete(k);
      }
    }
    const existing = this.windows.get(key);
    if (!existing || nowMs >= existing.resetAtMs) {
      const resetAtMs = nowMs + windowMs;
      this.windows.set(key, { count: 1, resetAtMs });
      return { allowed: 1 <= limit, count: 1, limit, resetAtMs, retryAfterSeconds: 0 };
    }
    existing.count += 1;
    const allowed = existing.count <= limit;
    return {
      allowed,
      count: existing.count,
      limit,
      resetAtMs: existing.resetAtMs,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
    };
  }
}
