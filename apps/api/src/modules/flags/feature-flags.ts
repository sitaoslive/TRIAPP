import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";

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
}
