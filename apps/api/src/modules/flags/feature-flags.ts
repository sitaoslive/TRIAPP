import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

export type FeatureFlagScope =
  | "global"
  | "environment"
  | "workspace"
  | "provider"
  | "agent"
  | "commercial";

export interface FeatureFlagRecord {
  flagKey: string;
  scopeType: FeatureFlagScope;
  scopeId: string;
  enabled: boolean;
  owner: string;
  purpose: string;
  rollbackBehavior: string;
  updatedAt: string;
}

/**
 * Prompt 02 Section 12: Controlled Feature Activation.
 * Unverified or unregistered capabilities default to disabled (fail-closed).
 */
/** Canonical kill-switch / activation keys consulted by production routes (D-002). */
export const FLAG_PAID_EXECUTION = "paid_execution";
export const FLAG_EXTERNAL_COMMS = "external_comms";
export const FLAG_AUTONOMOUS_MISSIONS = "autonomous_missions";
export const FLAG_COMMERCE_CHECKOUT = "commerce_checkout";

export class FeatureFlagService {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public async setFlag(params: {
    flagKey: string;
    scopeType: FeatureFlagScope;
    scopeId: string;
    enabled: boolean;
    owner: string;
    purpose: string;
    rollbackBehavior: string;
    now?: Date;
  }): Promise<FeatureFlagRecord> {
    if (!params.flagKey.trim() || !params.scopeId.trim() || !params.owner.trim() || !params.purpose.trim()) {
      throw new ValidationError("flagKey, scopeId, owner, and purpose are required");
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO feature_flags (flag_key, scope_type, scope_id, enabled, owner, purpose, rollback_behavior, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (flag_key, scope_type, scope_id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         owner = EXCLUDED.owner,
         purpose = EXCLUDED.purpose,
         rollback_behavior = EXCLUDED.rollback_behavior,
         updated_at = EXCLUDED.updated_at`,
      [
        params.flagKey.trim(),
        params.scopeType,
        params.scopeId.trim(),
        params.enabled,
        params.owner.trim(),
        params.purpose.trim(),
        params.rollbackBehavior.trim() || "Revert flag to disabled",
        nowIso,
      ],
    );

    return {
      flagKey: params.flagKey.trim(),
      scopeType: params.scopeType,
      scopeId: params.scopeId.trim(),
      enabled: params.enabled,
      owner: params.owner.trim(),
      purpose: params.purpose.trim(),
      rollbackBehavior: params.rollbackBehavior.trim() || "Revert flag to disabled",
      updatedAt: nowIso,
    };
  }

  /**
   * Resolves a flag fail-closed: returns true ONLY when enabled for the target scope
   * AND not explicitly disabled at global scope.
   */
  public async isEnabled(
    flagKey: string,
    scopeType: FeatureFlagScope,
    scopeId: string,
  ): Promise<boolean> {
    if (scopeType !== "global") {
      const globalRow = await this.db.query<{ enabled: boolean | number }>(
        `SELECT enabled FROM feature_flags WHERE flag_key = $1 AND scope_type = 'global' AND scope_id = 'global'`,
        [flagKey],
      );
      if (globalRow.rows[0] && !Boolean(globalRow.rows[0].enabled)) {
        return false;
      }
    }

    const res = await this.db.query<{ enabled: boolean | number }>(
      `SELECT enabled FROM feature_flags WHERE flag_key = $1 AND scope_type = $2 AND scope_id = $3`,
      [flagKey, scopeType, scopeId],
    );
    return Boolean(res.rows[0]?.enabled);
  }

  /**
   * D-002 kill switch: throws unless the flag is explicitly enabled for the
   * workspace (and not globally disabled). Routes for paid/external actions
   * call this so flags actually govern execution. To avoid breaking
   * unconfigured deployments silently, callers may pass
   * `allowWhenUnregistered` only for non-spending paths.
   */
  public async assertEnabled(
    flagKey: string,
    workspaceId: string,
    options: { allowWhenUnregistered?: boolean } = {},
  ): Promise<void> {
    const globalRow = await this.db.query<{ enabled: boolean | number }>(
      `SELECT enabled FROM feature_flags WHERE flag_key = $1 AND scope_type = 'global' AND scope_id = 'global'`,
      [flagKey],
    );
    if (globalRow.rows[0] && !Boolean(globalRow.rows[0].enabled)) {
      throw new PolicyBlockedError(
        `Feature flag "${flagKey}" is globally disabled (kill switch)`,
        "EMERGENCY_HALT_ACTIVE",
        403,
      );
    }
    const res = await this.db.query<{ enabled: boolean | number }>(
      `SELECT enabled FROM feature_flags WHERE flag_key = $1 AND scope_type = 'workspace' AND scope_id = $2`,
      [flagKey, workspaceId],
    );
    const row = res.rows[0];
    if (!row) {
      if (options.allowWhenUnregistered) return;
      throw new PolicyBlockedError(
        `Feature flag "${flagKey}" is not enabled for this workspace (fail-closed)`,
        "EMERGENCY_HALT_ACTIVE",
        403,
      );
    }
    if (!Boolean(row.enabled)) {
      throw new PolicyBlockedError(
        `Feature flag "${flagKey}" is disabled for this workspace`,
        "EMERGENCY_HALT_ACTIVE",
        403,
      );
    }
  }
}
