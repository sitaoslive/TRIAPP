import { randomUUID } from "node:crypto";
import {
  BudgetPolicySchema,
  BudgetReservationSchema,
  type BudgetPolicy,
  type BudgetReservation,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import { approvalPayloadHash } from "../governance/governance-service.js";
import {
  AuthorizationError,
  BudgetPolicyError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";

export interface SetBudgetPolicyInput {
  workspaceId: string;
  prepaidOnly: boolean;
  dailyCapCents: number;
  weeklyCapCents: number;
  monthlyCapCents: number;
}

export interface ReserveBudgetInput {
  workspaceId: string;
  idempotencyKey: string;
  provider: string;
  estimatedCostCents: number | null | undefined;
  /**
   * Legacy sandbox hint only. Outside NODE_ENV=test this boolean is ignored:
   * prepaid evidence must come from a server-side registered/persisted wallet
   * (findings B-006/C-007). It never authorizes spend by itself in production.
   */
  prepaidWalletVerified: boolean;
  /** When set, an approved approval_requests row for this workspace/target/cost gates the reservation (C-008). */
  approvalId?: string;
  /** C-008 binding: when set, the approval must match these exactly. */
  approvalActionType?: string;
  approvalTargetId?: string;
  approvalPayload?: unknown;
  actorUserId?: string;
  now?: Date;
}

export const DEFAULT_GLOBAL_DAILY_CAP_CENTS = 500; // USD $5.00/day aggregate prepaid ceiling across ALL workspaces
// P0-06: there is deliberately NO auto-top-up path in this module. Recording
// a verified prepaid balance never moves money; insufficient balance blocks.

/**
 * A provider-call outcome is ambiguous when the call may have executed (and
 * may have cost money) but no definite result was observed: timeouts,
 * network failures, 5xx, or errors explicitly flagged ambiguous. Ambiguous
 * outcomes must keep their budget hold for reconciliation — never release
 * (would under-count spend) and never blind-retry (could double-spend).
 */
export function isAmbiguousProviderOutcome(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { ambiguous?: unknown; name?: unknown; details?: Record<string, unknown> };
  if (e.ambiguous === true || e.details?.ambiguous === true) return true;
  if (e.name === "TimeoutError" || e.name === "AbortError") return true;
  const httpStatus = e.details?.httpStatus;
  if (typeof httpStatus === "number" && httpStatus >= 500) return true;
  return err instanceof Error && /network failure|timed? ?out|outcome unknown|ambiguous/i.test(err.message);
}

export class FinancialGovernor {
  private readonly db: DatabaseClient;
  private readonly globalPrepaidOnly: boolean;
  private readonly globalDailyCapCents: number;
  private readonly requireServerSideWalletVerification: boolean;
  private readonly verifiedPrepaidWallets = new Map<
    string,
    { balanceCents: number; verifiedAtMs: number; expiresAtMs: number }
  >();

  public constructor(
    db: DatabaseClient,
    globalPrepaidOnly = true,
    globalDailyCapCents = DEFAULT_GLOBAL_DAILY_CAP_CENTS,
    requireServerSideWalletVerification = false,
  ) {
    this.db = db;
    this.globalPrepaidOnly = globalPrepaidOnly;
    this.globalDailyCapCents = globalDailyCapCents;
    this.requireServerSideWalletVerification = requireServerSideWalletVerification;
  }

  public registerVerifiedPrepaidWallet(
    provider: string,
    balanceCents: number,
    ttlSeconds = 3600,
    now: Date = new Date(),
  ): void {
    if (!provider.trim() || !Number.isInteger(balanceCents) || balanceCents < 0) {
      throw new ValidationError("provider and non-negative integer balanceCents are required");
    }
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new ValidationError("ttlSeconds must be a positive integer");
    }
    const nowMs = now.getTime();
    this.verifiedPrepaidWallets.set(provider.trim().toLowerCase(), {
      balanceCents,
      verifiedAtMs: nowMs,
      expiresAtMs: nowMs + ttlSeconds * 1000,
    });
  }

  /**
   * Persists a server-side verified prepaid wallet balance (finding A-012).
   * This DB row — not a caller boolean — is the evidence reserveBudget trusts.
   * Registration is an operator/platform action; there is no top-up path here:
   * recording a balance never moves money.
   */
  public async registerVerifiedPrepaidWalletPersisted(
    provider: string,
    balanceCents: number,
    ttlSeconds = 3600,
    now: Date = new Date(),
  ): Promise<void> {
    this.registerVerifiedPrepaidWallet(provider, balanceCents, ttlSeconds, now);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    await this.db.query(
      `INSERT INTO prepaid_wallets (provider, balance_cents, verified_at, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (provider) DO UPDATE SET
         balance_cents = EXCLUDED.balance_cents,
         verified_at = EXCLUDED.verified_at,
         expires_at = EXCLUDED.expires_at`,
      [provider.trim().toLowerCase(), balanceCents, now.toISOString(), expiresAt],
    );
  }

  public getVerifiedPrepaidWalletBalance(provider: string, now: Date = new Date()): number | null {
    const entry = this.verifiedPrepaidWallets.get(provider.trim().toLowerCase());
    if (!entry) {
      return null;
    }
    if (now.getTime() > entry.expiresAtMs) {
      return null;
    }
    return entry.balanceCents;
  }

  public async setPolicy(input: SetBudgetPolicyInput): Promise<BudgetPolicy> {
    if (this.globalPrepaidOnly && !input.prepaidOnly) {
      throw new BudgetPolicyError(
        "Global TRINITY_PREPAID_ONLY=true forbids disabling prepaid-only mode",
        "PREPAID_ONLY_VIOLATION",
      );
    }
    if (
      !Number.isInteger(input.dailyCapCents) ||
      !Number.isInteger(input.weeklyCapCents) ||
      !Number.isInteger(input.monthlyCapCents) ||
      input.dailyCapCents < 0 ||
      input.weeklyCapCents < 0 ||
      input.monthlyCapCents < 0
    ) {
      throw new ValidationError("Budget caps must be non-negative integer cents");
    }
    if (input.dailyCapCents > this.globalDailyCapCents) {
      throw new BudgetPolicyError(
        `Daily cap cannot exceed the global prepaid ceiling of ${this.globalDailyCapCents} cents (USD 5/day, no top-ups)`,
        "BUDGET_EXCEEDED",
        { window: "global_daily", capCents: this.globalDailyCapCents },
      );
    }
    if (input.dailyCapCents > input.weeklyCapCents || input.weeklyCapCents > input.monthlyCapCents) {
      throw new ValidationError("Budget caps must satisfy daily <= weekly <= monthly");
    }

    const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO budget_policies (workspace_id, prepaid_only, daily_cap_cents, weekly_cap_cents, monthly_cap_cents, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (workspace_id) DO UPDATE SET
         prepaid_only = EXCLUDED.prepaid_only,
         daily_cap_cents = EXCLUDED.daily_cap_cents,
         weekly_cap_cents = EXCLUDED.weekly_cap_cents,
         monthly_cap_cents = EXCLUDED.monthly_cap_cents,
         updated_at = EXCLUDED.updated_at`,
      [
        input.workspaceId,
        input.prepaidOnly,
        input.dailyCapCents,
        input.weeklyCapCents,
        input.monthlyCapCents,
        now,
      ],
    );

    return BudgetPolicySchema.parse({
      workspaceId: input.workspaceId,
      prepaidOnly: input.prepaidOnly,
      dailyCapCents: input.dailyCapCents,
      weeklyCapCents: input.weeklyCapCents,
      monthlyCapCents: input.monthlyCapCents,
      updatedAt: now,
    });
  }

  public async getPolicy(workspaceId: string): Promise<BudgetPolicy | null> {
    const result = await this.db.query<{
      workspace_id: string;
      prepaid_only: boolean | number;
      daily_cap_cents: number | string;
      weekly_cap_cents: number | string;
      monthly_cap_cents: number | string;
      updated_at: string;
    }>(
      `SELECT workspace_id, prepaid_only, daily_cap_cents, weekly_cap_cents, monthly_cap_cents, updated_at
       FROM budget_policies WHERE workspace_id = $1`,
      [workspaceId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return BudgetPolicySchema.parse({
      workspaceId: row.workspace_id,
      prepaidOnly: Boolean(row.prepaid_only),
      dailyCapCents: Number(row.daily_cap_cents),
      weeklyCapCents: Number(row.weekly_cap_cents),
      monthlyCapCents: Number(row.monthly_cap_cents),
      updatedAt: row.updated_at,
    });
  }

  public async reserveBudget(input: ReserveBudgetInput): Promise<BudgetReservation> {
    return (await this.reserveBudgetInternal(input)).reservation;
  }

  private async reserveBudgetInternal(
    input: ReserveBudgetInput,
  ): Promise<{ reservation: BudgetReservation; replayed: boolean }> {
    if (
      input.estimatedCostCents === null ||
      input.estimatedCostCents === undefined ||
      !Number.isInteger(input.estimatedCostCents) ||
      input.estimatedCostCents <= 0
    ) {
      throw new BudgetPolicyError(
        "Paid action blocked: exact positive integer cost estimate is required",
        "UNKNOWN_COST_BLOCKED",
      );
    }
    const estimatedCostCents = input.estimatedCostCents;
    if (estimatedCostCents > this.globalDailyCapCents) {
      throw new BudgetPolicyError(
        `Estimated cost exceeds the global prepaid ceiling of ${this.globalDailyCapCents} cents (USD 5/day)`,
        "BUDGET_EXCEEDED",
        { window: "global_daily", requestedCents: estimatedCostCents, capCents: this.globalDailyCapCents },
      );
    }
    if (!input.idempotencyKey.trim() || !input.provider.trim()) {
      throw new ValidationError("idempotencyKey and provider are required");
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const monthStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    return this.db.withTransaction(async (tx) => {
      // C-005: serialize check-then-insert per workspace AND globally on
      // Postgres so concurrent reservations cannot both pass the caps.
      // SQLite path is already serialized by BEGIN IMMEDIATE + tx queue.
      if (this.db.engine === "postgres") {
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `budget-reservation:global`,
        ]);
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `budget-reservation:${input.workspaceId}`,
        ]);
      }
      // Idempotency check first
      const existingRes = await tx.query<{
        id: string;
        workspace_id: string;
        idempotency_key: string;
        provider: string;
        reserved_cents: number | string;
        settled_cents: number | string | null;
        status: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, workspace_id, idempotency_key, provider, reserved_cents, settled_cents, status, created_at, updated_at
         FROM budget_reservations
         WHERE workspace_id = $1 AND idempotency_key = $2`,
        [input.workspaceId, input.idempotencyKey],
      );

      const existing = existingRes.rows[0];
      if (existing) {
        if (
          existing.provider.trim().toLowerCase() !== input.provider.trim().toLowerCase() ||
          Number(existing.reserved_cents) !== estimatedCostCents
        ) {
          throw new ConflictError(
            "Idempotency key already used with different reservation parameters",
            "IDEMPOTENCY_CONFLICT",
          );
        }
        return { replayed: true, reservation: BudgetReservationSchema.parse({
          id: existing.id,
          workspaceId: existing.workspace_id,
          idempotencyKey: existing.idempotency_key,
          provider: existing.provider,
          reservedCents: Number(existing.reserved_cents),
          settledCents: existing.settled_cents === null ? null : Number(existing.settled_cents),
          status: existing.status,
          createdAt: existing.created_at,
          updatedAt: existing.updated_at,
        }) };
      }

      // C-008: approvals actually gate execution. Mandatory above the
      // threshold (0 in staging/production), bound to workspace/action/
      // target/payload-hash/cost, expiring, and consumed single-use inside
      // this same transaction — a later failure rolls the consumption back,
      // a successful reservation can never reuse the approval. Idempotent
      // replays returned above without consuming again.
      const approvalThreshold = Number(
        process.env.TRINITY_APPROVAL_REQUIRED_ABOVE_CENTS ??
          (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "staging"
            ? "0" : "500"),
      );
      if (input.approvalId !== undefined ||
          (Number.isFinite(approvalThreshold) && estimatedCostCents > approvalThreshold)) {
        if (!input.approvalId) {
          throw new AuthorizationError(
            "Approved approval request is required for this paid action",
            "AUTHORIZATION_DENIED",
          );
        }
        const appr = await tx.query<{
          status: string; estimated_cost_cents: number | string;
          action_type: string; target_id: string;
          payload_hash: string | null; expires_at: string | null;
          consumed_at: string | null;
        }>(
          `SELECT status, estimated_cost_cents, action_type, target_id,
                  payload_hash, expires_at, consumed_at
           FROM approval_requests WHERE id = $1 AND workspace_id = $2`,
          [input.approvalId, input.workspaceId],
        );
        const row = appr.rows[0];
        if (!row || row.status !== "approved") {
          throw new AuthorizationError(
            "Paid action blocked: approval is missing, pending, rejected, expired, or belongs to another workspace",
            "AUTHORIZATION_DENIED",
          );
        }
        if (row.consumed_at) {
          throw new AuthorizationError(
            "Paid action blocked: approval was already consumed (single-use)",
            "AUTHORIZATION_DENIED",
          );
        }
        if (!row.expires_at || Date.parse(row.expires_at) <= now.getTime()) {
          throw new AuthorizationError(
            "Paid action blocked: approval has expired", "AUTHORIZATION_DENIED",
          );
        }
        if (input.approvalActionType !== undefined &&
            input.approvalActionType !== row.action_type) {
          throw new AuthorizationError(
            "Paid action blocked: approval was granted for a different actionType",
            "AUTHORIZATION_DENIED",
          );
        }
        if (input.approvalTargetId !== undefined &&
            input.approvalTargetId !== row.target_id) {
          throw new AuthorizationError(
            "Paid action blocked: approval was granted for a different targetId",
            "AUTHORIZATION_DENIED",
          );
        }
        if (input.approvalPayload !== undefined) {
          const expected = approvalPayloadHash({
            actionType: row.action_type, targetId: row.target_id,
            estimatedCostCents: Number(row.estimated_cost_cents),
            payload: input.approvalPayload,
          });
          const unbound = approvalPayloadHash({
            actionType: row.action_type, targetId: row.target_id,
            estimatedCostCents: Number(row.estimated_cost_cents),
          });
          if (row.payload_hash !== unbound && row.payload_hash !== expected) {
            throw new AuthorizationError(
              "Paid action blocked: execution payload does not match the approved payload hash",
              "AUTHORIZATION_DENIED",
            );
          }
        }
        if (estimatedCostCents > Number(row.estimated_cost_cents)) {
          throw new AuthorizationError(
            "Paid action blocked: cost exceeds the approved amount",
            "AUTHORIZATION_DENIED",
          );
        }
        const consumed = await tx.query(
          `UPDATE approval_requests SET consumed_at = $1, consumed_by = $2
           WHERE id = $3 AND workspace_id = $4 AND status = 'approved' AND consumed_at IS NULL`,
          [nowIso, input.actorUserId ?? `provider:${input.provider}`, input.approvalId, input.workspaceId],
        );
        if (consumed.rowCount === 0) {
          throw new AuthorizationError(
            "Paid action blocked: approval was already consumed (single-use)",
            "AUTHORIZATION_DENIED",
          );
        }
      }

      const policyRes = await tx.query<{
        prepaid_only: boolean | number;
        daily_cap_cents: number | string;
        weekly_cap_cents: number | string;
        monthly_cap_cents: number | string;
      }>(
        `SELECT prepaid_only, daily_cap_cents, weekly_cap_cents, monthly_cap_cents
         FROM budget_policies WHERE workspace_id = $1`,
        [input.workspaceId],
      );

      const policyRow = policyRes.rows[0];
      if (!policyRow) {
        throw new BudgetPolicyError(
          "No budget policy configured for workspace; paid actions fail closed",
          "BUDGET_EXCEEDED",
        );
      }

      const mustBePrepaid = this.globalPrepaidOnly || Boolean(policyRow.prepaid_only);
      const providerKey = input.provider.trim().toLowerCase();
      // A-012: persisted wallet evidence first (survives restarts), then the
      // in-memory registry. A caller boolean is honored ONLY under
      // NODE_ENV=test sandbox runs and never when server-side verification
      // is required (B-006/C-007).
      let walletVerified = false;
      let walletEvidenceFound = false;
      let walletBalanceCents: number | null = null;
      let walletVerifiedAtIso: string | null = null;
      try {
        const walletRes = await tx.query<{
          balance_cents: number | string;
          verified_at: string;
          expires_at: string;
        }>(
          `SELECT balance_cents, verified_at, expires_at FROM prepaid_wallets WHERE provider = $1`,
          [providerKey],
        );
        const walletRow = walletRes.rows[0];
        if (walletRow) {
          walletEvidenceFound = true;
          walletBalanceCents = Number(walletRow.balance_cents);
          walletVerifiedAtIso = walletRow.verified_at;
          walletVerified = Date.parse(walletRow.expires_at) > now.getTime();
        }
      } catch {
        // Table absent on an unmigrated DB: no evidence, fail closed below
        // unless the in-memory registry has a fresh entry.
        walletEvidenceFound = false;
      }
      if (!walletEvidenceFound) {
        const walletEntry = this.verifiedPrepaidWallets.get(providerKey);
        if (walletEntry !== undefined) {
          walletEvidenceFound = true;
          walletBalanceCents = walletEntry.balanceCents;
          walletVerifiedAtIso = new Date(walletEntry.verifiedAtMs).toISOString();
          walletVerified = now.getTime() <= walletEntry.expiresAtMs;
        }
      }
      if (
        !walletEvidenceFound &&
        !this.requireServerSideWalletVerification &&
        process.env.NODE_ENV === "test"
      ) {
        walletVerified = input.prepaidWalletVerified;
      }
      if (mustBePrepaid && walletEvidenceFound && walletVerified &&
          walletBalanceCents !== null && walletVerifiedAtIso !== null) {
        // P0-06: the verified balance is a snapshot. Holds/commits placed
        // since verification draw against it in aggregate — checking each
        // reservation against the full balance alone would let concurrent
        // holds collectively exceed the prepaid wallet (no auto-top-up).
        const drawnRes = await tx.query<{ total: number | string | null }>(
          `SELECT COALESCE(SUM(CASE WHEN status = 'committed' THEN settled_cents ELSE reserved_cents END), 0) AS total
           FROM budget_reservations
           WHERE lower(provider) = $1 AND status IN ('held', 'committed')
             AND created_at >= $2`,
          [providerKey, walletVerifiedAtIso],
        );
        const drawnCents = Number(drawnRes.rows[0]?.total ?? 0);
        walletVerified = drawnCents + estimatedCostCents <= walletBalanceCents;
      }
      if (mustBePrepaid && !walletVerified) {
        throw new BudgetPolicyError(
          "Paid action blocked: verified prepaid provider wallet with sufficient balance is required",
          "PREPAID_ONLY_VIOLATION",
        );
      }

      // Part 18 Section 6: Enforce GLOBAL aggregate daily ceiling across ALL workspaces atomically
      const globalDailyRes = await tx.query<{ total: number | string | null }>(
        `SELECT COALESCE(SUM(CASE WHEN status = 'committed' THEN settled_cents ELSE reserved_cents END), 0) AS total
         FROM budget_reservations
         WHERE status IN ('held', 'committed')
           AND created_at >= $1`,
        [dayStart],
      );
      const globalDailyUsed = Number(globalDailyRes.rows[0]?.total ?? 0);
      if (globalDailyUsed + estimatedCostCents > this.globalDailyCapCents) {
        throw new BudgetPolicyError(
          `Global aggregate daily ceiling (${this.globalDailyCapCents}¢) exceeded across workspaces`,
          "BUDGET_EXCEEDED",
          {
            window: "global_daily",
            usedCents: globalDailyUsed,
            requestedCents: estimatedCostCents,
            capCents: this.globalDailyCapCents,
          },
        );
      }

      const sumSince = async (sinceIso: string): Promise<number> => {
        const res = await tx.query<{ total: number | string | null }>(
          `SELECT COALESCE(SUM(CASE WHEN status = 'committed' THEN settled_cents ELSE reserved_cents END), 0) AS total
           FROM budget_reservations
           WHERE workspace_id = $1
             AND status IN ('held', 'committed')
             AND created_at >= $2`,
          [input.workspaceId, sinceIso],
        );
        return Number(res.rows[0]?.total ?? 0);
      };

      const dailyUsed = await sumSince(dayStart);
      const weeklyUsed = await sumSince(weekStart);
      const monthlyUsed = await sumSince(monthStart);

      const dailyCap = Number(policyRow.daily_cap_cents);
      const weeklyCap = Number(policyRow.weekly_cap_cents);
      const monthlyCap = Number(policyRow.monthly_cap_cents);

      if (dailyUsed + estimatedCostCents > dailyCap) {
        throw new BudgetPolicyError("Daily budget cap exceeded", "BUDGET_EXCEEDED", {
          window: "daily",
          usedCents: dailyUsed,
          requestedCents: estimatedCostCents,
          capCents: dailyCap,
        });
      }
      if (weeklyUsed + estimatedCostCents > weeklyCap) {
        throw new BudgetPolicyError("Weekly budget cap exceeded", "BUDGET_EXCEEDED", {
          window: "weekly",
          usedCents: weeklyUsed,
          requestedCents: estimatedCostCents,
          capCents: weeklyCap,
        });
      }
      if (monthlyUsed + estimatedCostCents > monthlyCap) {
        throw new BudgetPolicyError("Monthly budget cap exceeded", "BUDGET_EXCEEDED", {
          window: "monthly",
          usedCents: monthlyUsed,
          requestedCents: estimatedCostCents,
          capCents: monthlyCap,
        });
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO budget_reservations
          (id, workspace_id, idempotency_key, provider, reserved_cents, settled_cents, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, NULL, 'held', $6, $7)`,
        [
          id,
          input.workspaceId,
          input.idempotencyKey,
          input.provider,
          estimatedCostCents,
          nowIso,
          nowIso,
        ],
      );

      return { replayed: false, reservation: BudgetReservationSchema.parse({
        id,
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        provider: input.provider,
        reservedCents: estimatedCostCents,
        settledCents: null,
        status: "held",
        createdAt: nowIso,
        updatedAt: nowIso,
      }) };
    });
  }

  public async commitReservation(
    workspaceId: string,
    reservationId: string,
    actualCostCents: number,
  ): Promise<BudgetReservation> {
    if (!Number.isInteger(actualCostCents) || actualCostCents < 0) {
      throw new ValidationError("actualCostCents must be a non-negative integer");
    }
    const now = new Date().toISOString();

    return this.db.withTransaction(async (tx) => {
      if (this.db.engine === "postgres") {
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["budget-reservation:global"]);
      }
      const found = await tx.query<{
        id: string;
        workspace_id: string;
        idempotency_key: string;
        provider: string;
        reserved_cents: number | string;
        settled_cents: number | string | null;
        status: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, workspace_id, idempotency_key, provider, reserved_cents, settled_cents, status, created_at, updated_at
         FROM budget_reservations WHERE id = $1 AND workspace_id = $2`,
        [reservationId, workspaceId],
      );

      const row = found.rows[0];
      if (!row) {
        throw new NotFoundError("Budget reservation not found");
      }
      // Idempotent commit replay (e.g. commit response was lost): the same
      // settlement returns the recorded result; a different amount is a
      // conflict requiring reconciliation, never a silent overwrite.
      if (row.status === "committed") {
        if (Number(row.settled_cents) === actualCostCents) {
          return BudgetReservationSchema.parse({
            id: row.id, workspaceId: row.workspace_id,
            idempotencyKey: row.idempotency_key, provider: row.provider,
            reservedCents: Number(row.reserved_cents),
            settledCents: Number(row.settled_cents), status: "committed",
            createdAt: row.created_at, updatedAt: row.updated_at,
          });
        }
        throw new ConflictError(
          `Reservation already committed at ${Number(row.settled_cents)} cents; cannot re-commit at ${actualCostCents} cents`,
          "IDEMPOTENCY_CONFLICT",
        );
      }
      if (row.status !== "held") {
        throw new ConflictError(`Cannot commit reservation in status "${row.status}"`);
      }

      // C-003: settlement can never exceed the reservation, the workspace
      // caps, or the global USD 5/day prepaid ceiling. Explicit error,
      // reservation stays held so the caller can release/re-reserve.
      const reservedCents = Number(row.reserved_cents);
      if (actualCostCents > reservedCents) {
        throw new BudgetPolicyError(
          `Settlement (${actualCostCents} cents) exceeds reserved amount (${reservedCents} cents); blocked`,
          "BUDGET_EXCEEDED",
          { window: "reservation", reservedCents, requestedCents: actualCostCents },
        );
      }
      const policyRes = await tx.query<{
        daily_cap_cents: number | string;
        weekly_cap_cents: number | string;
        monthly_cap_cents: number | string;
      }>(
        `SELECT daily_cap_cents, weekly_cap_cents, monthly_cap_cents
         FROM budget_policies WHERE workspace_id = $1`,
        [workspaceId],
      );
      const policy = policyRes.rows[0];
      if (!policy) {
        throw new BudgetPolicyError(
          "No budget policy configured for workspace; settlement fails closed",
          "BUDGET_EXCEEDED",
        );
      }
      const commitNow = new Date();
      const windows: Array<{ name: string; sinceMs: number; cap: number; global?: boolean }> = [
        { name: "global_daily", sinceMs: 24 * 60 * 60 * 1000, cap: this.globalDailyCapCents, global: true },
        { name: "daily", sinceMs: 24 * 60 * 60 * 1000, cap: Number(policy.daily_cap_cents) },
        { name: "weekly", sinceMs: 7 * 24 * 60 * 60 * 1000, cap: Number(policy.weekly_cap_cents) },
        { name: "monthly", sinceMs: 30 * 24 * 60 * 60 * 1000, cap: Number(policy.monthly_cap_cents) },
      ];
      for (const w of windows) {
        const sinceIso = new Date(commitNow.getTime() - w.sinceMs).toISOString();
        // Sum others (excluding this reservation, counted at actual cost).
        const sumRes = w.global
          ? await tx.query<{ total: number | string | null }>(
              `SELECT COALESCE(SUM(CASE WHEN status = 'committed' THEN settled_cents ELSE reserved_cents END), 0) AS total
               FROM budget_reservations
               WHERE status IN ('held', 'committed') AND created_at >= $1 AND id <> $2`,
              [sinceIso, reservationId],
            )
          : await tx.query<{ total: number | string | null }>(
              `SELECT COALESCE(SUM(CASE WHEN status = 'committed' THEN settled_cents ELSE reserved_cents END), 0) AS total
               FROM budget_reservations
               WHERE workspace_id = $1 AND status IN ('held', 'committed')
                 AND created_at >= $2 AND id <> $3`,
              [workspaceId, sinceIso, reservationId],
            );
        const othersUsed = Number(sumRes.rows[0]?.total ?? 0);
        if (othersUsed + actualCostCents > w.cap) {
          throw new BudgetPolicyError(
            `Settlement exceeds ${w.name} cap (${w.cap} cents); blocked`,
            "BUDGET_EXCEEDED",
            { window: w.name, usedCents: othersUsed, requestedCents: actualCostCents, capCents: w.cap },
          );
        }
      }

      const committed = await tx.query(
        `UPDATE budget_reservations
         SET status = 'committed', settled_cents = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status = 'held'`,
        [actualCostCents, now, reservationId, workspaceId],
      );
      if (committed.rowCount === 0) {
        throw new ConflictError("Reservation state changed concurrently; settlement requires reconciliation");
      }

      return BudgetReservationSchema.parse({
        id: row.id,
        workspaceId: row.workspace_id,
        idempotencyKey: row.idempotency_key,
        provider: row.provider,
        reservedCents: Number(row.reserved_cents),
        settledCents: actualCostCents,
        status: "committed",
        createdAt: row.created_at,
        updatedAt: now,
      });
    });
  }

  public async releaseReservation(
    workspaceId: string,
    reservationId: string,
  ): Promise<BudgetReservation> {
    const now = new Date().toISOString();

    return this.db.withTransaction(async (tx) => {
      const found = await tx.query<{
        id: string;
        workspace_id: string;
        idempotency_key: string;
        provider: string;
        reserved_cents: number | string;
        status: string;
        created_at: string;
      }>(
        `SELECT id, workspace_id, idempotency_key, provider, reserved_cents, status, created_at
         FROM budget_reservations WHERE id = $1 AND workspace_id = $2`,
        [reservationId, workspaceId],
      );

      const row = found.rows[0];
      if (!row) {
        throw new NotFoundError("Budget reservation not found");
      }
      // Idempotent release replay returns the recorded release.
      if (row.status === "released") {
        return BudgetReservationSchema.parse({
          id: row.id, workspaceId: row.workspace_id,
          idempotencyKey: row.idempotency_key, provider: row.provider,
          reservedCents: Number(row.reserved_cents), settledCents: 0,
          status: "released", createdAt: row.created_at, updatedAt: now,
        });
      }
      if (row.status !== "held") {
        throw new ConflictError(`Cannot release reservation in status "${row.status}"`);
      }

      const released = await tx.query(
        `UPDATE budget_reservations
         SET status = 'released', settled_cents = 0, updated_at = $1
         WHERE id = $2 AND workspace_id = $3 AND status = 'held'`,
        [now, reservationId, workspaceId],
      );
      if (released.rowCount === 0) {
        throw new ConflictError("Reservation state changed concurrently; release requires reconciliation");
      }

      return BudgetReservationSchema.parse({
        id: row.id,
        workspaceId: row.workspace_id,
        idempotencyKey: row.idempotency_key,
        provider: row.provider,
        reservedCents: Number(row.reserved_cents),
        settledCents: 0,
        status: "released",
        createdAt: row.created_at,
        updatedAt: now,
      });
    });
  }

  /**
   * P0-06 reserve-before-call execution: the ONLY sanctioned shape for a
   * consequential paid provider call.
   *  - Unknown/over-cap cost blocks in reserveBudget; `call` never runs.
   *  - An idempotency-key replay never re-runs `call` (the prior attempt
   *    may already have spent); it conflicts and requires reconciliation.
   *  - Success commits the actual cost (partial cost releases the unused
   *    remainder implicitly: only settled_cents counts against caps).
   *  - Definite failure releases the hold. Ambiguous failure (timeout /
   *    network / 5xx / flagged) KEEPS the hold for reconciliation and is
   *    never blind-retried here.
   *  - Actual cost above the reservation cannot commit; the hold is kept
   *    and the overage surfaces as an explicit BudgetPolicyError.
   */
  public async executeWithBudgetReservation<T>(
    input: ReserveBudgetInput,
    call: (reservation: BudgetReservation) => Promise<T>,
    actualCostCents: number | ((result: T) => number),
    options: { isAmbiguousError?: (err: unknown) => boolean } = {},
  ): Promise<{ result: T; reservation: BudgetReservation }> {
    const { reservation, replayed } = await this.reserveBudgetInternal(input);
    if (replayed) {
      throw new ConflictError(
        `Idempotency key "${input.idempotencyKey}" already has a reservation in status "${reservation.status}"; provider call not re-run — reconcile the prior attempt first`,
        "IDEMPOTENCY_CONFLICT",
      );
    }
    let result: T;
    try {
      result = await call(reservation);
    } catch (err) {
      const ambiguous = (options.isAmbiguousError ?? isAmbiguousProviderOutcome)(err);
      if (!ambiguous) {
        await this.releaseReservation(input.workspaceId, reservation.id).catch(() => undefined);
      }
      // Ambiguous: hold intentionally retained for reconciliation/recovery.
      throw err;
    }
    const actual = typeof actualCostCents === "function" ? actualCostCents(result) : actualCostCents;
    const committed = await this.commitReservation(input.workspaceId, reservation.id, actual);
    return { result, reservation: committed };
  }

  /**
   * Part 18 Section 6: Reclaims abandoned 'held' reservations older than maxAgeSeconds.
   */
  public async recoverExpiredReservations(
    maxAgeSeconds = 900,
    now = new Date(),
    workspaceId?: string,
  ): Promise<{ recoveredCount: number; releasedCents: number }> {
    if (!Number.isInteger(maxAgeSeconds) || maxAgeSeconds <= 0) {
      throw new ValidationError("maxAgeSeconds must be a positive integer");
    }
    const cutoffIso = new Date(now.getTime() - maxAgeSeconds * 1000).toISOString();
    const nowIso = now.toISOString();

    return this.db.withTransaction(async (tx) => {
      // Bounded batch (D-016/D-017); workspace-scoped unless platform caller
      // explicitly passes no workspace (route enforces platform admin then).
      const stale = workspaceId
        ? await tx.query<{ id: string; reserved_cents: number | string }>(
            `SELECT id, reserved_cents FROM budget_reservations
             WHERE status = 'held' AND created_at <= $1 AND workspace_id = $2
             ORDER BY created_at ASC LIMIT 500`,
            [cutoffIso, workspaceId],
          )
        : await tx.query<{ id: string; reserved_cents: number | string }>(
            `SELECT id, reserved_cents FROM budget_reservations
             WHERE status = 'held' AND created_at <= $1
             ORDER BY created_at ASC LIMIT 500`,
            [cutoffIso],
          );
      let releasedCents = 0;
      for (const row of stale.rows) {
        releasedCents += Number(row.reserved_cents);
        await tx.query(
          `UPDATE budget_reservations
           SET status = 'released', settled_cents = 0, updated_at = $1
           WHERE id = $2 AND status = 'held'`,
          [nowIso, row.id],
        );
      }
      return { recoveredCount: stale.rows.length, releasedCents };
    });
  }
}
