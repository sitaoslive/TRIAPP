import { randomUUID } from "node:crypto";
import {
  BudgetPolicySchema,
  BudgetReservationSchema,
  type BudgetPolicy,
  type BudgetReservation,
} from "@triapp/contracts";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import {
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
  prepaidWalletVerified: boolean;
  rejectReplay?: boolean;
  now?: Date;
}

export const DEFAULT_GLOBAL_DAILY_CAP_CENTS = 500; // USD $5.00/day aggregate prepaid ceiling across ALL workspaces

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

  public async reserveBudget(input: ReserveBudgetInput, transaction?: QueryExecutor): Promise<BudgetReservation> {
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
    if (!input.idempotencyKey.trim() || !input.provider.trim()) {
      throw new ValidationError("idempotencyKey and provider are required");
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const monthStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const reserve = async (tx: QueryExecutor): Promise<BudgetReservation> => {
      // One transaction-scoped lock across every API replica and workspace.
      if (this.db.engine === "postgres") await tx.query("SELECT pg_advisory_xact_lock(547210, 16)");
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
          existing.provider !== input.provider ||
          Number(existing.reserved_cents) !== estimatedCostCents
        ) {
          throw new ConflictError(
            "Idempotency key already used with different reservation parameters",
            "IDEMPOTENCY_CONFLICT",
          );
        }
        if (input.rejectReplay) throw new ConflictError("Paid dispatch already reserved; reconcile before retry", "IDEMPOTENCY_CONFLICT");
        return BudgetReservationSchema.parse({
          id: existing.id,
          workspaceId: existing.workspace_id,
          idempotencyKey: existing.idempotency_key,
          provider: existing.provider,
          reservedCents: Number(existing.reserved_cents),
          settledCents: existing.settled_cents === null ? null : Number(existing.settled_cents),
          status: existing.status,
          createdAt: existing.created_at,
          updatedAt: existing.updated_at,
        });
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
      const walletEntry = this.verifiedPrepaidWallets.get(input.provider.trim().toLowerCase());
      const walletExpired = walletEntry !== undefined && now.getTime() > walletEntry.expiresAtMs;
      let walletVerified = false;
      if (walletEntry !== undefined) {
        // A balance snapshot is not reusable for every call: subtract all outstanding
        // reservations and settlements since verification across every workspace.
        const exposure = await tx.query<{ total: number | string | null }>(
          `SELECT COALESCE(SUM(CASE WHEN status = 'committed' THEN settled_cents ELSE reserved_cents END), 0) AS total
           FROM budget_reservations WHERE LOWER(TRIM(provider)) = $1
           AND (status = 'held' OR (status = 'committed' AND updated_at >= $2))`,
          [input.provider.trim().toLowerCase(), new Date(walletEntry.verifiedAtMs).toISOString()],
        );
        const used = Number(exposure.rows[0]?.total ?? 0);
        walletVerified = !walletExpired && now.getTime() >= walletEntry.verifiedAtMs &&
          walletEntry.balanceCents - used >= estimatedCostCents;
      } else if (!this.requireServerSideWalletVerification) {
        walletVerified = input.prepaidWalletVerified;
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
         WHERE status = 'held' OR (status = 'committed' AND updated_at >= $1)`,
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
             AND (status = 'held' OR (status = 'committed' AND updated_at >= $2))`,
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

      return BudgetReservationSchema.parse({
        id,
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        provider: input.provider,
        reservedCents: estimatedCostCents,
        settledCents: null,
        status: "held",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    };
    return transaction ? reserve(transaction) : this.db.withTransaction(reserve);
  }

  public async commitReservation(
    workspaceId: string,
    reservationId: string,
    actualCostCents: number,
    transaction?: QueryExecutor,
  ): Promise<BudgetReservation> {
    if (!Number.isInteger(actualCostCents) || actualCostCents < 0) {
      throw new ValidationError("actualCostCents must be a non-negative integer");
    }
    const now = new Date().toISOString();

    const settle = async (tx: QueryExecutor): Promise<BudgetReservation> => {
      // One transaction-scoped lock across every API replica and workspace.
      if (this.db.engine === "postgres") await tx.query("SELECT pg_advisory_xact_lock(547210, 16)");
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
      if (row.status !== "held") {
        throw new ConflictError(`Cannot commit reservation in status "${row.status}"`);
      }

      if (actualCostCents > Number(row.reserved_cents)) {
        throw new BudgetPolicyError("Actual cost exceeds reserved amount; reconciliation required", "BUDGET_EXCEEDED");
      }
      const updated = await tx.query(
        `UPDATE budget_reservations
         SET status = 'committed', settled_cents = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status = 'held'`,
        [actualCostCents, now, reservationId, workspaceId],
      );
      if (updated.rowCount !== 1) throw new ConflictError("Reservation changed concurrently");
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
    };
    return transaction ? settle(transaction) : this.db.withTransaction(settle);
  }

  public async releaseReservation(
    workspaceId: string,
    reservationId: string,
    transaction?: QueryExecutor,
  ): Promise<BudgetReservation> {
    const now = new Date().toISOString();

    const settle = async (tx: QueryExecutor): Promise<BudgetReservation> => {
      // One transaction-scoped lock across every API replica and workspace.
      if (this.db.engine === "postgres") await tx.query("SELECT pg_advisory_xact_lock(547210, 16)");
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
      if (row.status !== "held") {
        throw new ConflictError(`Cannot release reservation in status "${row.status}"`);
      }

      const updated = await tx.query(
        `UPDATE budget_reservations
         SET status = 'released', settled_cents = 0, updated_at = $1
         WHERE id = $2 AND workspace_id = $3 AND status = 'held'`,
        [now, reservationId, workspaceId],
      );
      if (updated.rowCount !== 1) throw new ConflictError("Reservation changed concurrently");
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
    };
    return transaction ? settle(transaction) : this.db.withTransaction(settle);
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
    // A timeout does not prove an external provider never charged the reservation.
    if (this.requireServerSideWalletVerification) return { recoveredCount: 0, releasedCents: 0 };
    const cutoffIso = new Date(now.getTime() - maxAgeSeconds * 1000).toISOString();
    const nowIso = now.toISOString();

    return this.db.withTransaction(async (tx) => {
      // One transaction-scoped lock across every API replica and workspace.
      if (this.db.engine === "postgres") await tx.query("SELECT pg_advisory_xact_lock(547210, 16)");
      const stale = await tx.query<{ id: string; reserved_cents: number | string }>(
        `SELECT id, reserved_cents FROM budget_reservations
         WHERE status = 'held' AND created_at <= $1 AND NOT EXISTS (SELECT 1 FROM nexus_jobs n WHERE n.reservation_id = budget_reservations.id AND n.workspace_id = budget_reservations.workspace_id) AND NOT EXISTS (SELECT 1 FROM ai_optimizer_dispatches d WHERE d.workspace_id = budget_reservations.workspace_id AND budget_reservations.idempotency_key = 'model:' || d.idempotency_key)${workspaceId ? " AND workspace_id = $2" : ""}`,
        workspaceId ? [cutoffIso, workspaceId] : [cutoffIso],
      );
      let releasedCents = 0;
      let recoveredCount = 0;
      for (const row of stale.rows) {
        const updated = await tx.query(
          `UPDATE budget_reservations
           SET status = 'released', settled_cents = 0, updated_at = $1
           WHERE id = $2 AND status = 'held'`,
          [nowIso, row.id],
        );
        if (updated.rowCount === 1) {
          recoveredCount += 1;
          releasedCents += Number(row.reserved_cents);
        }
      }
      return { recoveredCount, releasedCents };
    });
  }
}
