import { QuantError, type Actor } from "./types.js";

/**
 * Quant emergency controls: global / account / strategy pause + kill switch.
 * Pause blocks new orders. Kill additionally requests cancellation of open
 * orders. Liquidation is a SEPARATE, explicit owner action — never automatic.
 * AI actors cannot override (clear) a halt; only the owner can resume.
 * In-memory here; persistence wiring (emergency_controls table via
 * control/emergency-controls.ts) is a routes-layer integration step.
 */

export type HaltScope = "global" | "account" | "strategy";
export type HaltLevel = "paused" | "killed";

export interface HaltRecord {
  scope: HaltScope;
  scopeId: string;
  level: HaltLevel;
  reason: string;
  setBy: string;
  setAt: string;
}

export class QuantEmergencyControls {
  private readonly halts = new Map<string, HaltRecord>();

  private key(scope: HaltScope, scopeId: string): string {
    return `${scope}:${scopeId}`;
  }

  public pause(scope: HaltScope, scopeId: string, reason: string, actor: Actor, now = new Date()): HaltRecord {
    return this.set(scope, scopeId, "paused", reason, actor, now);
  }

  /** Kill switch: halt + cancel-open-orders intent. Does NOT liquidate. */
  public kill(scope: HaltScope, scopeId: string, reason: string, actor: Actor, now = new Date()): HaltRecord {
    return this.set(scope, scopeId, "killed", reason, actor, now);
  }

  private set(scope: HaltScope, scopeId: string, level: HaltLevel, reason: string, actor: Actor, now: Date): HaltRecord {
    if (!scopeId.trim() || !reason.trim()) throw new QuantError("HALT_INPUT", "scopeId and reason required");
    const record: HaltRecord = { scope, scopeId, level, reason, setBy: actor.id, setAt: now.toISOString() };
    const existing = this.halts.get(this.key(scope, scopeId));
    // Never downgrade killed -> paused implicitly.
    if (existing?.level === "killed" && level === "paused") return existing;
    this.halts.set(this.key(scope, scopeId), record);
    return record;
  }

  /** Only the owner may clear a halt. AI/system override attempts are rejected. */
  public resume(scope: HaltScope, scopeId: string, actor: Actor): boolean {
    if (actor.kind !== "owner") {
      throw new QuantError("HALT_OVERRIDE_FORBIDDEN", `actor kind '${actor.kind}' cannot clear a quant halt`);
    }
    return this.halts.delete(this.key(scope, scopeId));
  }

  public activeHalts(accountId: string, strategyId: string): HaltRecord[] {
    const out: HaltRecord[] = [];
    for (const [scope, id] of [["global", "*"], ["account", accountId], ["strategy", strategyId]] as const) {
      const h = this.halts.get(this.key(scope, id));
      if (h) out.push(h);
    }
    return out;
  }

  public isHalted(accountId: string, strategyId: string): boolean {
    return this.activeHalts(accountId, strategyId).length > 0;
  }

  public shouldCancelOpenOrders(accountId: string, strategyId: string): boolean {
    return this.activeHalts(accountId, strategyId).some((h) => h.level === "killed");
  }

  /**
   * Liquidation requires an explicit, separate owner instruction naming the
   * account. It is never triggered by pause/kill and never by an AI actor.
   */
  public authorizeLiquidation(accountId: string, actor: Actor, explicitConfirmation: string): { accountId: string; authorizedBy: string } {
    if (actor.kind !== "owner") {
      throw new QuantError("LIQUIDATION_FORBIDDEN", "only the owner can authorize liquidation");
    }
    if (explicitConfirmation !== `LIQUIDATE ${accountId}`) {
      throw new QuantError("LIQUIDATION_CONFIRMATION", `confirmation must be exactly "LIQUIDATE ${accountId}"`);
    }
    return { accountId, authorizedBy: actor.id };
  }

  public list(): HaltRecord[] {
    return [...this.halts.values()];
  }
}
