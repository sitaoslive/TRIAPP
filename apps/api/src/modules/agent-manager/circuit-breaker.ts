export type ProviderHealthState =
  | "healthy"
  | "degraded"
  | "rate_limited"
  | "quota_exhausted"
  | "unavailable"
  | "disabled";

interface CircuitEntry {
  consecutiveFailures: number;
  state: ProviderHealthState;
  openedUntilMs: number | null;
}

/**
 * Prompt 05 Sections 46–47: Provider & Model Circuit Breaker.
 * Opens after calibrated consecutive failures, blocks calls during cooldown,
 * and recovers cleanly when a bounded probe succeeds.
 */
export class ProviderCircuitBreaker {
  private readonly entries = new Map<string, CircuitEntry>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  public constructor(opts: { failureThreshold?: number; cooldownMs?: number } = {}) {
    this.failureThreshold = opts.failureThreshold ?? 3;
    this.cooldownMs = opts.cooldownMs ?? 30_000;
  }

  public isAllowed(key: string, nowMs = Date.now()): boolean {
    const entry = this.entries.get(key);
    if (!entry) return true;
    if (entry.state === "disabled") return false;
    if (entry.openedUntilMs !== null && nowMs < entry.openedUntilMs) {
      return false;
    }
    return true;
  }

  public getState(key: string, nowMs = Date.now()): ProviderHealthState {
    const entry = this.entries.get(key);
    if (!entry) return "healthy";
    if (entry.openedUntilMs !== null && nowMs >= entry.openedUntilMs && entry.state !== "disabled") {
      return "degraded";
    }
    return entry.state;
  }

  public recordSuccess(key: string): void {
    this.entries.set(key, {
      consecutiveFailures: 0,
      state: "healthy",
      openedUntilMs: null,
    });
  }

  public recordFailure(
    key: string,
    kind: "rate_limited" | "quota_exhausted" | "unavailable" = "unavailable",
    nowMs = Date.now(),
  ): ProviderHealthState {
    const current = this.entries.get(key) ?? {
      consecutiveFailures: 0,
      state: "healthy" as ProviderHealthState,
      openedUntilMs: null,
    };
    const nextFailures = current.consecutiveFailures + 1;
    if (kind === "quota_exhausted" || nextFailures >= this.failureThreshold) {
      const nextState: ProviderHealthState = kind;
      this.entries.set(key, {
        consecutiveFailures: nextFailures,
        state: nextState,
        openedUntilMs: nowMs + this.cooldownMs,
      });
      return nextState;
    }
    this.entries.set(key, {
      consecutiveFailures: nextFailures,
      state: "degraded",
      openedUntilMs: null,
    });
    return "degraded";
  }

  public snapshot(): CircuitSnapshotEntry[] {
    return [...this.entries.entries()].map(([key, e]) => ({ key, ...e }));
  }

  public restore(entries: readonly CircuitSnapshotEntry[]): void {
    this.entries.clear();
    for (const e of entries.slice(0, 500)) {
      this.entries.set(e.key, {
        consecutiveFailures: Math.max(0, Math.floor(e.consecutiveFailures)),
        state: e.state,
        openedUntilMs: e.openedUntilMs,
      });
    }
  }

  public disable(key: string): void {
    this.entries.set(key, {
      consecutiveFailures: this.failureThreshold,
      state: "disabled",
      openedUntilMs: null,
    });
  }
}

export interface CircuitSnapshotEntry {
  key: string;
  consecutiveFailures: number;
  state: ProviderHealthState;
  openedUntilMs: number | null;
}
