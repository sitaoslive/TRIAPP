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

/** Minimal executor shape (DatabaseClient satisfies it structurally). */
export interface RateLimitQueryExecutor {
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly (string | number | boolean | null)[],
  ): Promise<{ rows: TRow[]; rowCount: number }>;
}

function assertValidHit(key: string, limit: number, windowMs: number): void {
  if (!key || key.length > 256) throw new Error("rate-limit key must be 1..256 chars");
  if (!Number.isInteger(limit) || limit < 1) throw new Error("rate-limit limit must be a positive integer");
  if (!Number.isInteger(windowMs) || windowMs < 1) throw new Error("rate-limit windowMs must be a positive integer");
}

/**
 * A-019 shared store backed by triapp.rate_limit_buckets
 * (migration 20261221120000). One atomic upsert per hit: concurrent
 * instances cannot both observe a stale count, and an expired window
 * resets in the same statement. Any DB error propagates so the HTTP
 * layer fails closed (503) instead of silently going unlimited.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  public readonly scope = "shared" as const;
  private hitsSincePrune = 0;

  public constructor(private readonly db: RateLimitQueryExecutor) {}

  public async hit(
    key: string, limit: number, windowMs: number, nowMs: number = Date.now(),
  ): Promise<RateLimitDecision> {
    assertValidHit(key, limit, windowMs);
    const resetAtMs = nowMs + windowMs;
    const result = await this.db.query<{ hit_count: number | string; window_reset_at_ms: number | string }>(
      `INSERT INTO rate_limit_buckets (bucket_key, hit_count, window_reset_at_ms, updated_at)
       VALUES ($1, 1, $3, now())
       ON CONFLICT (bucket_key) DO UPDATE SET
         hit_count = CASE WHEN rate_limit_buckets.window_reset_at_ms <= $2
                          THEN 1 ELSE rate_limit_buckets.hit_count + 1 END,
         window_reset_at_ms = CASE WHEN rate_limit_buckets.window_reset_at_ms <= $2
                          THEN $3 ELSE rate_limit_buckets.window_reset_at_ms END,
         updated_at = now()
       RETURNING hit_count, window_reset_at_ms`,
      [key, nowMs, resetAtMs],
    );
    const row = result.rows[0];
    if (!row) throw new Error("rate-limit upsert returned no row (fail-closed)");
    const count = Number(row.hit_count);
    const effectiveReset = Number(row.window_reset_at_ms);
    const allowed = count <= limit;
    this.hitsSincePrune += 1;
    if (this.hitsSincePrune >= 1000) {
      this.hitsSincePrune = 0;
      // Best-effort hygiene only; never let pruning affect the decision.
      void this.pruneExpired(nowMs).catch(() => undefined);
    }
    return {
      allowed,
      count,
      limit,
      resetAtMs: effectiveReset,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((effectiveReset - nowMs) / 1000)),
    };
  }

  /** Remove expired buckets (bounded batch). Returns rows removed. */
  public async pruneExpired(nowMs: number = Date.now(), batch = 500): Promise<number> {
    const bounded = Math.max(1, Math.min(Math.trunc(batch) || 500, 5000));
    const result = await this.db.query(
      `DELETE FROM rate_limit_buckets
       WHERE bucket_key IN (
         SELECT bucket_key FROM rate_limit_buckets
         WHERE window_reset_at_ms <= $1 ORDER BY window_reset_at_ms LIMIT $2
       )`,
      [nowMs, bounded],
    );
    return result.rowCount;
  }
}

/**
 * Pick the store for a database engine: Postgres => shared PG store;
 * anything else => in-memory, explicitly labeled single_instance so
 * health/metrics/docs never claim cross-instance consistency.
 */
export function rateLimitStoreForEngine(
  engine: "postgres" | "sqlite" | "none",
  db: RateLimitQueryExecutor,
): RateLimitStore {
  return engine === "postgres" ? new PostgresRateLimitStore(db) : new InMemoryRateLimitStore();
}
