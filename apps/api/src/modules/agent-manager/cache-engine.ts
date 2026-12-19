import { createHash } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";

export type PrivacyTier = "public" | "internal" | "confidential" | "highly_restricted";

export interface CacheKeyInput {
  workspaceId: string;
  actorScope: string;
  routeId: string;
  promptVersion: string;
  dependencyVersion: string;
  privacyTier: PrivacyTier;
  normalizedInput: string;
}

export interface CacheHitResult {
  hit: true;
  cacheKey: string;
  response: Record<string, unknown>;
  tokensSaved: number;
}

export interface PromptCacheBreakEvenInput {
  writeCostMicroCents: number;
  readCostMicroCents: number;
  uncachedCostMicroCents: number;
  expectedReuseCount: number;
}

export interface PromptCacheBreakEvenResult {
  shouldWriteCache: boolean;
  projectedUncachedTotalMicroCents: number;
  projectedCachedTotalMicroCents: number;
  projectedNetSavingsMicroCents: number;
}

/**
 * Prompt 05 Sections 31–36 & 43: Workspace-Isolated Exact Cache, Request Coalescing & Break-Even Analyzer.
 * Never caches `confidential` or `highly_restricted` payloads, never shares entries across workspaces,
 * and coalesces concurrent identical requests to prevent double-billing.
 */
export class InferenceCacheEngine {
  private readonly db: DatabaseClient;
  private readonly inFlight = new Map<string, Promise<Record<string, unknown>>>();

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public static buildCacheKey(input: CacheKeyInput): string {
    const canonical = JSON.stringify([
      input.workspaceId,
      input.actorScope,
      input.routeId,
      input.promptVersion,
      input.dependencyVersion,
      input.privacyTier,
      input.normalizedInput.trim(),
    ]);
    return createHash("sha256").update(canonical).digest("hex");
  }

  /**
   * Prompt 05 Section 35: Fixed-precision integer break-even analysis before deliberate cache writes.
   */
  public static analyzePromptCacheBreakEven(
    input: PromptCacheBreakEvenInput,
  ): PromptCacheBreakEvenResult {
    if (
      !Number.isInteger(input.writeCostMicroCents) ||
      !Number.isInteger(input.readCostMicroCents) ||
      !Number.isInteger(input.uncachedCostMicroCents) ||
      !Number.isInteger(input.expectedReuseCount) ||
      input.expectedReuseCount < 1
    ) {
      throw new ValidationError("Break-even inputs must be integers with expectedReuseCount >= 1");
    }
    const projectedUncachedTotalMicroCents = input.uncachedCostMicroCents * input.expectedReuseCount;
    const projectedCachedTotalMicroCents =
      input.writeCostMicroCents + input.readCostMicroCents * Math.max(0, input.expectedReuseCount - 1);
    const projectedNetSavingsMicroCents =
      projectedUncachedTotalMicroCents - projectedCachedTotalMicroCents;

    return {
      shouldWriteCache: projectedNetSavingsMicroCents > 0,
      projectedUncachedTotalMicroCents,
      projectedCachedTotalMicroCents,
      projectedNetSavingsMicroCents,
    };
  }

  public async get(
    workspaceId: string,
    cacheKey: string,
    privacyTier: PrivacyTier,
    now = new Date(),
  ): Promise<CacheHitResult | null> {
    if (privacyTier === "confidential" || privacyTier === "highly_restricted") {
      return null;
    }
    const nowIso = now.toISOString();
    const res = await this.db.query<{
      response_json: string;
      tokens_saved: number | string;
      expires_at: string;
    }>(
      `SELECT response_json, tokens_saved, expires_at
       FROM inference_cache
       WHERE cache_key = $1 AND workspace_id = $2`,
      [cacheKey, workspaceId],
    );
    const row = res.rows[0];
    if (!row || row.expires_at <= nowIso) {
      return null;
    }

    await this.db.query(
      "UPDATE inference_cache SET hit_count = hit_count + 1 WHERE cache_key = $1 AND workspace_id = $2",
      [cacheKey, workspaceId],
    );
    return {
      hit: true,
      cacheKey,
      response: JSON.parse(row.response_json) as Record<string, unknown>,
      tokensSaved: Number(row.tokens_saved),
    };
  }

  public async put(params: {
    workspaceId: string;
    cacheKey: string;
    routeId: string;
    dependencyVersion: string;
    privacyTier: PrivacyTier;
    response: Record<string, unknown>;
    tokensSaved: number;
    ttlSeconds?: number;
    now?: Date;
  }): Promise<boolean> {
    if (params.privacyTier === "confidential" || params.privacyTier === "highly_restricted") {
      return false;
    }
    const now = params.now ?? new Date();
    const ttl = params.ttlSeconds ?? 3600;
    const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();
    await this.db.query(
      `INSERT INTO inference_cache
        (cache_key, workspace_id, route_id, dependency_version, privacy_tier, response_json,
         tokens_saved, hit_count, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9)
       ON CONFLICT (cache_key) DO UPDATE SET
         response_json = EXCLUDED.response_json,
         dependency_version = EXCLUDED.dependency_version,
         tokens_saved = EXCLUDED.tokens_saved,
         expires_at = EXCLUDED.expires_at`,
      [
        params.cacheKey,
        params.workspaceId,
        params.routeId,
        params.dependencyVersion,
        params.privacyTier,
        JSON.stringify(params.response),
        Math.max(0, Math.floor(params.tokensSaved)),
        expiresAt,
        now.toISOString(),
      ],
    );
    return true;
  }

  public async invalidateWorkspace(
    workspaceId: string,
    dependencyVersion?: string,
  ): Promise<number> {
    if (dependencyVersion) {
      const res = await this.db.query(
        "DELETE FROM inference_cache WHERE workspace_id = $1 AND dependency_version = $2",
        [workspaceId, dependencyVersion],
      );
      return res.rowCount;
    }
    const res = await this.db.query("DELETE FROM inference_cache WHERE workspace_id = $1", [
      workspaceId,
    ]);
    return res.rowCount;
  }

  /**
   * Prompt 05 Section 43: In-flight Request Coalescing scoped strictly by workspace + cacheKey.
   */
  public async coalesce(
    workspaceId: string,
    cacheKey: string,
    executor: () => Promise<Record<string, unknown>>,
  ): Promise<{ response: Record<string, unknown>; coalesced: boolean }> {
    const scopedKey = `${workspaceId}:${cacheKey}`;
    const existing = this.inFlight.get(scopedKey);
    if (existing) {
      const response = await existing;
      return { response, coalesced: true };
    }

    const promise = executor().finally(() => {
      this.inFlight.delete(scopedKey);
    });
    this.inFlight.set(scopedKey, promise);
    const response = await promise;
    return { response, coalesced: false };
  }
}
