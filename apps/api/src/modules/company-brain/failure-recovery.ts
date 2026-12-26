// Failure-recovery rules (owner directive 2026-12-24). Permanent rules:
// DB failure -> reconnect + preserve pending work; webhook failure -> retry
// + reconcile; broken deployment -> roll back to healthy version; failed
// publication -> diagnose + reschedule; expired credential -> refresh when
// supported or request renewal; corrupted artifact -> restore verified
// version; budget exhaustion -> pause paid operations; duplicate-transaction
// risk -> stop and reconcile before any retry. Fail closed, never fake success.

export type RecoveryFailureKind =
  | 'database-connection' | 'webhook' | 'broken-deployment' | 'failed-publication'
  | 'expired-credential' | 'corrupted-artifact' | 'budget-exhausted' | 'duplicate-transaction-risk';

export interface RecoveryPlan {
  kind: RecoveryFailureKind;
  actions: string[];
  retryAllowed: boolean;
  escalateToOwner: boolean;
  reason: string;
}

const plan = (kind: RecoveryFailureKind, actions: string[], retryAllowed: boolean,
  escalateToOwner: boolean, reason: string): RecoveryPlan =>
  ({ kind, actions, retryAllowed, escalateToOwner, reason });

export function CompanyBrainPlanRecovery(kind: RecoveryFailureKind,
  ctx: Record<string, unknown> = {}): RecoveryPlan {
  switch (kind) {
    case 'database-connection':
      return plan(kind, ['preserve-pending-work', 'reconnect-with-backoff', 'verify-health', 'drain-pending-work'],
        true, false, 'pending work is preserved, never dropped on reconnect');
    case 'webhook':
      return ctx.outcomeUncertain === true
        ? plan(kind, ['stop-blind-retry', 'reconcile-remote-state', 'retry-only-if-not-applied'], false, false,
          'uncertain webhook outcome must reconcile before retry')
        : plan(kind, ['retry-with-backoff', 'reconcile-remote-state'], true, false,
          'known-failed webhook retries, then reconciles');
    case 'broken-deployment':
      return ctx.healthyVersion
        ? plan(kind, [`rollback-to:${String(ctx.healthyVersion)}`, 'verify-health', 'preserve-pending-work'], false, false,
          'roll back to last verified healthy version')
        : plan(kind, ['halt-traffic', 'request-owner-decision'], false, true,
          'no verified healthy version to roll back to');
    case 'failed-publication':
      if (ctx.outcomeUncertain === true && ctx.alreadyPublished !== true) {
        return plan(kind, ['stop-blind-retry', 'reconcile-remote-state'], false, false,
          'uncertain publication must reconcile before rescheduling');
      }
      return ctx.alreadyPublished === true
        ? plan(kind, ['record-published-id', 'do-not-republish'], false, false,
          'already published remotely; republishing would duplicate')
        : plan(kind, ['diagnose-cause', 'fix-cause', 'reschedule'], true, false,
          'diagnose first, then reschedule once cause is fixed');
    case 'expired-credential':
      return ctx.refreshSupported === true && ctx.revoked !== true
        ? plan(kind, ['refresh-credential', 'verify-credential'], true, false, 'refresh supported')
        : plan(kind, ['pause-affected-operations', 'request-owner-renewal'], false, true,
          'expired credential is never used; owner renewal required');
    case 'corrupted-artifact':
      return ctx.verifiedVersionHash
        ? plan(kind, ['quarantine-corrupted', `restore-verified:${String(ctx.verifiedVersionHash)}`, 'verify-hash'],
          false, false, 'restore only a hash-verified version')
        : plan(kind, ['quarantine-corrupted', 'request-owner-decision'], false, true,
          'no verified version available to restore');
    case 'budget-exhausted':
      return plan(kind, ['pause-paid-operations', 'allow-free-and-readonly', 'resume-only-when-budget-positive'],
        false, false, 'paid operations pause; no auto-top-up, no silent spend');
    case 'duplicate-transaction-risk':
      return ctx.verifiedNotApplied === true
        ? plan(kind, ['reconciled-not-applied', 'retry-once-with-same-idempotency-key'], true, false,
          'reconciliation proved the transaction never applied')
        : plan(kind, ['stop', 'reconcile-before-retry'], false, false,
          'duplicate risk: stop and reconcile before any retry');
  }
}

/** Pending work survives DB disconnects; drains in order after reconnect. */
export class CompanyBrainPendingWorkQueue {
  private items: Array<{ idempotencyKey: string; payload: unknown; attempts: number }> = [];
  private seen = new Set<string>();
  private draining = false;
  enqueue(idempotencyKey: string, payload: unknown): boolean {
    if (this.seen.has(idempotencyKey)) return false;
    this.seen.add(idempotencyKey);
    this.items.push({ idempotencyKey, payload, attempts: 0 });
    return true;
  }
  get size(): number { return this.items.length; }
  async drain(connected: boolean,
    apply: (item: { idempotencyKey: string; payload: unknown }) => Promise<void>): Promise<number> {
    if (!connected || this.draining) return 0;
    this.draining = true;
    try {
    let done = 0;
    while (this.items.length > 0) {
      const item = this.items[0] as { idempotencyKey: string; payload: unknown; attempts: number };
      item.attempts += 1;
      try { await apply(item); this.items.shift(); done += 1; }
      catch { break; } // preserve this and all later pending work
    }
    return done;
    } finally { this.draining = false; }
  }
}

export function CompanyBrainBackoffMs(attempt: number, baseMs = 1000, capMs = 60000): number {
  if (attempt < 0) throw new Error('attempt must be >= 0');
  return Math.min(capMs, baseMs * 2 ** attempt);
}

export function CompanyBrainRollbackTarget(
  versions: Array<{ id: string; healthy: boolean; deployedAt: number }>, brokenId: string): string | null {
  const candidates = versions.filter((v) => v.healthy && v.id !== brokenId)
    .sort((a, b) => b.deployedAt - a.deployedAt);
  return candidates[0]?.id ?? null;
}

export function CompanyBrainRescheduleAt(now: number, attempt: number, maxAttempts = 3): number | null {
  return attempt >= maxAttempts ? null : now + CompanyBrainBackoffMs(attempt, 5 * 60_000, 6 * 3_600_000);
}

export function CompanyBrainRestoreArtifact(
  artifact: { hash: string }, manifest: Record<string, string>, name: string): string | null {
  const verified = manifest[name];
  return verified && verified !== artifact.hash ? verified : null;
}

export function CompanyBrainPaidOperationAllowed(budgetRemainingCents: number, costCents: number): boolean {
  return Number.isSafeInteger(costCents) && costCents >= 0 &&
    Number.isSafeInteger(budgetRemainingCents) && budgetRemainingCents >= 0 &&
    costCents <= budgetRemainingCents;
}
