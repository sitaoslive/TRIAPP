import {
  EmergencyControlRecordSchema,
  EmergencyControlScopeSchema,
  type EmergencyControlRecord,
  type EmergencyControlScope,
} from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export class EmergencyControlsService {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public async setControl(params: {
    scopeType: EmergencyControlScope;
    scopeId: string;
    halted: boolean;
    reason: string;
    updatedBy: string;
    now?: Date;
  }): Promise<EmergencyControlRecord> {
    const scopeType = EmergencyControlScopeSchema.parse(params.scopeType);
    const scopeId = params.scopeId.trim();
    const reason = params.reason.trim();
    const updatedBy = params.updatedBy.trim();

    if (!scopeId || !reason || !updatedBy) {
      throw new ValidationError("scopeId, reason, and updatedBy are required");
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO emergency_controls (scope_type, scope_id, halted, reason, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (scope_type, scope_id) DO UPDATE SET
         halted = EXCLUDED.halted,
         reason = EXCLUDED.reason,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [scopeType, scopeId, params.halted, reason, updatedBy, nowIso],
    );

    return EmergencyControlRecordSchema.parse({
      scopeType,
      scopeId,
      halted: params.halted,
      reason,
      updatedBy,
      updatedAt: nowIso,
    });
  }


  /**
   * Expo frontend wiring (BT-07): honest read-back of halt state. A scope
   * with no stored row reports halted=false with null reason/updatedBy/
   * updatedAt — absence is stated, never dressed up as a recorded resume.
   */
  public async getControlState(
    scopeType: EmergencyControlScope,
    scopeId: string,
  ): Promise<{
    scopeType: EmergencyControlScope;
    scopeId: string;
    halted: boolean;
    reason: string | null;
    updatedBy: string | null;
    updatedAt: string | null;
  }> {
    const parsedScope = EmergencyControlScopeSchema.parse(scopeType);
    const res = await this.db.query<{
      halted: boolean | number;
      reason: string;
      updated_by: string;
      updated_at: string;
    }>(
      `SELECT halted, reason, updated_by, updated_at FROM emergency_controls
       WHERE scope_type = $1 AND scope_id = $2`,
      [parsedScope, scopeId],
    );
    const row = res.rows[0];
    if (!row) {
      return { scopeType: parsedScope, scopeId, halted: false, reason: null, updatedBy: null, updatedAt: null };
    }
    return {
      scopeType: parsedScope,
      scopeId,
      halted: Boolean(row.halted),
      reason: row.reason,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    };
  }

  public async isHalted(scopeType: EmergencyControlScope, scopeId: string): Promise<boolean> {
    const res = await this.db.query<{ halted: boolean | number }>(
      `SELECT halted FROM emergency_controls WHERE scope_type = $1 AND scope_id = $2`,
      [scopeType, scopeId],
    );
    return Boolean(res.rows[0]?.halted);
  }

  /**
   * Canonical halt scopes for any execution path (P0-10): direct API job
   * submission, scheduler enqueue, and background worker execution must all
   * honour the same controls. Mobile clients reach these same API paths, so
   * enforcement here is the API-side guarantee; native Android halt UX is
   * tracked separately (PR #35) and is not duplicated here.
   */
  public static executionHaltChecks(
    workspaceId: string,
    options: { paid?: boolean; externalComms?: boolean } = {},
  ): Array<{ scopeType: EmergencyControlScope; scopeId: string }> {
    const checks: Array<{ scopeType: EmergencyControlScope; scopeId: string }> = [
      { scopeType: "global_autonomous_missions", scopeId: "global" },
      { scopeType: "workspace", scopeId: workspaceId },
    ];
    if (options.paid) {
      checks.push({ scopeType: "global_paid_execution", scopeId: "global" });
    }
    if (options.externalComms) {
      checks.push({ scopeType: "global_external_comms", scopeId: "global" });
    }
    return checks;
  }

  public async assertExecutionNotHalted(
    workspaceId: string,
    options: { paid?: boolean; externalComms?: boolean } = {},
  ): Promise<void> {
    await this.assertNotHalted(
      EmergencyControlsService.executionHaltChecks(workspaceId, options),
    );
  }

  public async assertNotHalted(
    checks: ReadonlyArray<{ scopeType: EmergencyControlScope; scopeId: string }>,
  ): Promise<void> {
    for (const check of checks) {
      if (await this.isHalted(check.scopeType, check.scopeId)) {
        throw new PolicyBlockedError(
          `Operation blocked by active emergency halt (${check.scopeType}:${check.scopeId})`,
          "EMERGENCY_HALT_ACTIVE",
          423,
          { scopeType: check.scopeType, scopeId: check.scopeId },
        );
      }
    }
  }
}
