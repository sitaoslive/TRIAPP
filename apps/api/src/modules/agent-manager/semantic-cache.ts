import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ValidationError } from "../../errors/app-error.js";
import type { PrivacyTier } from "./cache-engine.js";

export interface SemanticCacheLookupInput {
  workspaceId: string;
  routeId: string;
  promptVersion: string;
  dependencyVersion: string;
  privacyTier: PrivacyTier;
  normalizedInput: string;
  embedding?: readonly number[];
  minSimilarity?: number;
  now?: Date;
}

export interface SemanticCacheHitResult {
  hit: true;
  entryId: string;
  similarity: number;
  response: Record<string, unknown>;
  tokensSaved: number;
}

export interface SemanticCachePutInput {
  workspaceId: string;
  routeId: string;
  promptVersion: string;
  dependencyVersion: string;
  privacyTier: PrivacyTier;
  normalizedInput: string;
  embedding?: readonly number[];
  response: Record<string, unknown>;
  tokensSaved: number;
  ttlSeconds?: number;
  now?: Date;
}

/**
 * Prompt 05 Section 32: Calibrated L2 Semantic Cache.
 * - Strictly workspace-isolated, route-isolated, prompt-version-isolated, and dependency-version-isolated.
 * - Strictly forbids caching `confidential` or `highly_restricted` payloads.
 * - Accepts external embedding vectors (e.g. from OmniRouteHttpAdapter.embed()) OR computes a
 *   deterministic L2-normalized character-trigram + token feature vector at $0 marginal cost.
 */
export class SemanticCacheEngine {
  private readonly db: DatabaseClient;

  public constructor(db: DatabaseClient) {
    this.db = db;
  }

  public static embedTextDeterministically(text: string, dimensions = 64): number[] {
    if (!Number.isInteger(dimensions) || dimensions < 16 || dimensions > 2048) {
      throw new ValidationError("Embedding dimensions must be an integer between 16 and 2048");
    }
    const normalized = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

    const vec = new Array<number>(dimensions).fill(0);
    if (!normalized) {
      return vec;
    }

    const tokens = normalized.split(" ").filter((t) => t.length > 0);
    const features: Array<{ key: string; weight: number }> = [];

    for (const token of tokens) {
      features.push({ key: `tok:${token}`, weight: 2.0 });
      const padded = `_${token}_`;
      for (let i = 0; i <= padded.length - 3; i += 1) {
        features.push({ key: `tri:${padded.slice(i, i + 3)}`, weight: 1.0 });
      }
    }

    for (const feature of features) {
      const digest = createHash("sha256").update(feature.key).digest();
      const idx = digest.readUInt32BE(0) % dimensions;
      const sign = (digest[4] ?? 0) % 2 === 0 ? 1 : -1;
      vec[idx] = (vec[idx] ?? 0) + sign * feature.weight;
    }

    let normSq = 0;
    for (const v of vec) {
      normSq += v * v;
    }
    if (normSq === 0) {
      return vec;
    }
    const norm = Math.sqrt(normSq);
    return vec.map((v) => v / norm);
  }

  public static cosineSimilarity(a: readonly number[], b: readonly number[]): number {
    if (a.length === 0 || a.length !== b.length) {
      return 0;
    }
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i += 1) {
      const va = a[i] ?? 0;
      const vb = b[i] ?? 0;
      dot += va * vb;
      normA += va * va;
      normB += vb * vb;
    }
    if (normA === 0 || normB === 0) {
      return 0;
    }
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  public async lookup(input: SemanticCacheLookupInput): Promise<SemanticCacheHitResult | null> {
    if (input.privacyTier === "confidential" || input.privacyTier === "highly_restricted") {
      return null;
    }

    const threshold = input.minSimilarity ?? 0.92;
    if (threshold < 0.75 || threshold > 1.0) {
      throw new ValidationError("minSimilarity must be between 0.75 and 1.0");
    }

    const queryVec =
      input.embedding && input.embedding.length > 0
        ? input.embedding
        : SemanticCacheEngine.embedTextDeterministically(input.normalizedInput);

    const nowIso = (input.now ?? new Date()).toISOString();
    const res = await this.db.query<{
      id: string;
      embedding_json: string;
      embedding_dimensions: number | string;
      response_json: string;
      tokens_saved: number | string;
      expires_at: string;
    }>(
      `SELECT id, embedding_json, embedding_dimensions, response_json, tokens_saved, expires_at
       FROM semantic_cache_entries
       WHERE workspace_id = $1
         AND route_id = $2
         AND prompt_version = $3
         AND dependency_version = $4
         AND privacy_tier = $5
         AND embedding_dimensions = $6
         AND expires_at > $7`,
      [
        input.workspaceId,
        input.routeId,
        input.promptVersion,
        input.dependencyVersion,
        input.privacyTier,
        queryVec.length,
        nowIso,
      ],
    );

    let bestRow: (typeof res.rows)[number] | null = null;
    let bestScore = -1;

    for (const row of res.rows) {
      const candidateVec = JSON.parse(row.embedding_json) as number[];
      const score = SemanticCacheEngine.cosineSimilarity(queryVec, candidateVec);
      if (score >= threshold && score > bestScore) {
        bestScore = score;
        bestRow = row;
      }
    }

    if (!bestRow) {
      return null;
    }

    await this.db.query(
      "UPDATE semantic_cache_entries SET hit_count = hit_count + 1 WHERE id = $1 AND workspace_id = $2",
      [bestRow.id, input.workspaceId],
    );

    return {
      hit: true,
      entryId: bestRow.id,
      similarity: Number(bestScore.toFixed(4)),
      response: JSON.parse(bestRow.response_json) as Record<string, unknown>,
      tokensSaved: Number(bestRow.tokens_saved),
    };
  }

  public async put(input: SemanticCachePutInput): Promise<string | null> {
    if (input.privacyTier === "confidential" || input.privacyTier === "highly_restricted") {
      return null;
    }
    if (!input.normalizedInput.trim()) {
      throw new ValidationError("normalizedInput must be non-empty");
    }

    const vector =
      input.embedding && input.embedding.length > 0
        ? input.embedding
        : SemanticCacheEngine.embedTextDeterministically(input.normalizedInput);

    const now = input.now ?? new Date();
    const ttlSeconds = input.ttlSeconds ?? 3600;
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    const id = randomUUID();

    await this.db.query(
      `INSERT INTO semantic_cache_entries
        (id, workspace_id, route_id, prompt_version, dependency_version, privacy_tier,
         normalized_input, embedding_json, embedding_dimensions, response_json,
         tokens_saved, hit_count, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $13)`,
      [
        id,
        input.workspaceId,
        input.routeId,
        input.promptVersion,
        input.dependencyVersion,
        input.privacyTier,
        input.normalizedInput.trim(),
        JSON.stringify(vector),
        vector.length,
        JSON.stringify(input.response),
        Math.max(0, Math.floor(input.tokensSaved)),
        expiresAt,
        now.toISOString(),
      ],
    );

    return id;
  }

  public async invalidateWorkspace(
    workspaceId: string,
    dependencyVersion?: string,
  ): Promise<number> {
    if (dependencyVersion) {
      const res = await this.db.query(
        "DELETE FROM semantic_cache_entries WHERE workspace_id = $1 AND dependency_version = $2",
        [workspaceId, dependencyVersion],
      );
      return res.rowCount;
    }
    const res = await this.db.query("DELETE FROM semantic_cache_entries WHERE workspace_id = $1", [
      workspaceId,
    ]);
    return res.rowCount;
  }
}
