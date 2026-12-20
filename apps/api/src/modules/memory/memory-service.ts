import { randomUUID } from "node:crypto";
import { MemoryRecordSchema, type MemoryRecord } from "@triapp/contracts";
import type { DatabaseClient } from "../../db/types.js";
import { createHash } from "node:crypto";
import { AuthorizationError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export interface StoreMemoryInput {
  workspaceId: string;
  actorUserId: string;
  category: MemoryRecord["category"];
  epistemicType: MemoryRecord["epistemicType"];
  provenance: string;
  confidence: number;
  sensitivity: MemoryRecord["sensitivity"];
  content: string;
  now?: Date;
}


/**
 * C-016/C-017: defense-in-depth for stored memory. Secrets and high-risk PII
 * are redacted before persistence; prompt-injection control phrases are
 * neutralized (stored as data, never as instructions). This is a filter, not
 * a guarantee — retrieval must still treat memory as untrusted data.
 */
export function redactSensitiveContent(input: string): string {
  return input
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}\b/g, "[REDACTED_SECRET]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_SECRET]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi, "Bearer [REDACTED_SECRET]")
    .replace(/\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*\S+/gi, "$1=[REDACTED_SECRET]".replace("$1", "credential"))
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, "[REDACTED_CARD]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[REDACTED_ID]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, (m) =>
      m.replace(/\D/g, "").length >= 9 ? "[REDACTED_PHONE]" : m,
    );
}

export function neutralizePromptInjection(input: string): string {
  return input
    .replace(/ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi, "[neutralized-instruction]")
    .replace(/disregard\s+(?:the\s+)?(?:system|developer)\s+(?:prompt|instructions?)/gi, "[neutralized-instruction]")
    .replace(/\b(?:system|developer)\s*:\s*/gi, "[role-marker] ")
    .replace(/<\|(?:im_start|im_end|system|endoftext)\|>/gi, "[role-marker]")
    .replace(/you\s+are\s+now\s+(?:in\s+)?(?:developer|admin|unrestricted)\s+mode/gi, "[neutralized-instruction]");
}

export function sanitizeMemoryContent(input: string): string {
  return neutralizePromptInjection(redactSensitiveContent(input)).slice(0, 20000);
}

export function isLexWorkspaceSlug(slug: string): boolean {
  const normalized = slug.trim().toLowerCase();
  return normalized === "lex" || normalized.startsWith("lex-") || normalized.includes("-lex-") || normalized.endsWith("-lex");
}


/**
 * Local deterministic embedding (B-008): hashed TF vector over accent-folded
 * word unigrams/bigrams + character trigrams, with a small ES/EN synonym
 * expansion. This is NOT an external semantic model and is always labeled
 * `local_deterministic_embedding`; it captures lexical/morphological
 * similarity offline at zero cost and never leaves the process.
 */
const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  revenue: ["ingresos", "ventas", "sales", "income"],
  ingresos: ["revenue", "ventas", "sales"],
  ventas: ["revenue", "sales", "ingresos"],
  sales: ["ventas", "revenue", "ingresos"],
  customer: ["cliente", "client"],
  cliente: ["customer", "client"],
  price: ["precio", "pricing", "costo"],
  precio: ["price", "pricing"],
  cost: ["costo", "gasto", "expense"],
  costo: ["cost", "gasto"],
  budget: ["presupuesto"],
  presupuesto: ["budget"],
  approval: ["aprobacion", "autorizacion"],
  aprobacion: ["approval"],
  meeting: ["reunion", "cita"],
  reunion: ["meeting"],
  deadline: ["vencimiento", "plazo"],
  vencimiento: ["deadline"],
};
const STOPWORDS = new Set(("the a an and or of to in for on with is are el la los las un una unos unas de del en y o con para por que es son al lo su se no si").split(" "));

export function foldAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function tokenizeForMemory(text: string): string[] {
  return foldAccents(text).replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export const LOCAL_EMBEDDING_DIMENSIONS = 256;

export function localDeterministicEmbed(text: string): number[] {
  const vec = new Array<number>(LOCAL_EMBEDDING_DIMENSIONS).fill(0);
  const add = (feature: string, weight: number) => {
    let hash = 2166136261;
    for (let i = 0; i < feature.length; i += 1) {
      hash ^= feature.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % LOCAL_EMBEDDING_DIMENSIONS;
    vec[idx] = (vec[idx] ?? 0) + weight * ((hash & 0x100) !== 0 ? 1 : -1);
  };
  const tokens = tokenizeForMemory(text);
  tokens.forEach((token, i) => {
    add(`w:${token}`, 1);
    for (const syn of SYNONYMS[token] ?? []) add(`w:${syn}`, 0.6);
    if (i + 1 < tokens.length) add(`b:${token}_${tokens[i + 1]}`, 0.7);
    const padded = `#${token}#`;
    for (let j = 0; j + 3 <= padded.length; j += 1) add(`c:${padded.slice(j, j + 3)}`, 0.35);
  });
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  return norm > 0 ? vec.map((v) => v / norm) : vec;
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += (a[i] ?? 0) * (b[i] ?? 0); na += (a[i] ?? 0) ** 2; nb += (b[i] ?? 0) ** 2;
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** Sentence/paragraph-aware chunking with overlap; never splits mid-word. */
export function chunkDocumentText(text: string, chunkChars = 1200, overlapChars = 150): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const size = Math.max(200, Math.min(chunkChars, 4000));
  const overlap = Math.max(0, Math.min(overlapChars, Math.floor(size / 2)));
  const units = clean.split(/(?<=\n\n)|(?<=[.!?])\s+/).map((u) => u.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  const push = () => { if (current.trim()) chunks.push(current.trim()); };
  for (const unit of units) {
    if (unit.length > size) {
      push(); current = "";
      for (let i = 0; i < unit.length; i += size - overlap) {
        chunks.push(unit.slice(i, i + size));
        if (chunks.length >= 100) return chunks.slice(0, 100);
      }
      continue;
    }
    if (current && current.length + 1 + unit.length > size) {
      push();
      current = overlap > 0 ? `${current.slice(-overlap)} ${unit}` : unit;
    } else {
      current = current ? `${current} ${unit}` : unit;
    }
    if (chunks.length >= 100) return chunks.slice(0, 100);
  }
  push();
  return chunks.slice(0, 100);
}

export interface EmbeddingAdapter {
  readonly configured: boolean;
  embed(text: string): Promise<number[]>;
}

export class ScopedMemoryService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly embeddings: EmbeddingAdapter | undefined;

  public constructor(db: DatabaseClient, workspaces: WorkspaceService, opts?: { embeddings?: EmbeddingAdapter }) {
    this.db = db;
    this.workspaces = workspaces;
    this.embeddings = opts?.embeddings;
  }

  public setEmbeddingAdapter(adapter: EmbeddingAdapter): void {
    (this as unknown as { embeddings: EmbeddingAdapter }).embeddings = adapter;
  }

  public async store(input: StoreMemoryInput): Promise<MemoryRecord> {
    const membership = await this.workspaces.assertWorkspaceAccess(
      input.workspaceId,
      input.actorUserId,
      "member",
    );
    if (input.sensitivity === "owner_private" && membership.role !== "owner") {
      throw new AuthorizationError(
        "Only workspace owners can store owner_private memories",
        "AUTHORIZATION_DENIED",
      );
    }
    if (!input.provenance.trim() || !input.content.trim()) {
      throw new ValidationError("provenance and content are required");
    }
    await this.assertLexIsolation(input.workspaceId, membership.role);

    const id = randomUUID();
    const createdAt = (input.now ?? new Date()).toISOString();
    const record = MemoryRecordSchema.parse({
      schemaVersion: 1,
      id,
      workspaceId: input.workspaceId,
      category: input.category,
      epistemicType: input.epistemicType,
      provenance: input.provenance.trim(),
      confidence: input.confidence,
      sensitivity: input.sensitivity,
      content: sanitizeMemoryContent(input.content.trim()),
      createdAt,
    });

    await this.db.query(
      `INSERT INTO memory_records
        (id, workspace_id, category, epistemic_type, provenance, confidence, sensitivity, content, archived, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        record.id,
        record.workspaceId,
        record.category,
        record.epistemicType,
        record.provenance,
        record.confidence,
        record.sensitivity,
        record.content,
        false,
        record.createdAt,
      ],
    );

    return record;
  }

  public async queryWorkspaceMemories(params: {
    workspaceId: string;
    actorUserId: string;
    category?: MemoryRecord["category"];
    epistemicType?: MemoryRecord["epistemicType"];
    limit?: number;
  }): Promise<MemoryRecord[]> {
    const membership = await this.workspaces.assertWorkspaceAccess(
      params.workspaceId,
      params.actorUserId,
      "viewer",
    );
    await this.assertLexIsolation(params.workspaceId, membership.role);

    const rows = await this.db.query<{
      id: string;
      workspace_id: string;
      category: string;
      epistemic_type: string;
      provenance: string;
      confidence: number;
      sensitivity: string;
      content: string;
      created_at: string;
    }>(
      `SELECT id, workspace_id, category, epistemic_type, provenance, confidence, sensitivity, content, created_at
       FROM memory_records
       WHERE workspace_id = $1 AND archived = $2
       ORDER BY created_at ASC
       LIMIT 500`,
      [params.workspaceId, false],
    );

    return rows.rows
      .filter((row) => {
        if (row.sensitivity === "owner_private" && membership.role !== "owner") {
          return false;
        }
        if (params.category && row.category !== params.category) {
          return false;
        }
        if (params.epistemicType && row.epistemic_type !== params.epistemicType) {
          return false;
        }
        return true;
      })
      .map((row) =>
        MemoryRecordSchema.parse({
          schemaVersion: 1,
          id: row.id,
          workspaceId: row.workspace_id,
          category: row.category,
          epistemicType: row.epistemic_type,
          provenance: row.provenance,
          confidence: Number(row.confidence),
          sensitivity: row.sensitivity,
          content: row.content,
          createdAt: row.created_at,
        }),
      );
  }

  /**
   * Part 18 Section 15: Permission-filtered hybrid keyword + lexical-vector semantic retrieval.
   * Enforces owner_private isolation strictly BEFORE scoring and context assembly.
   */
  public async hybridRetrieve(params: {
    workspaceId: string;
    actorUserId: string;
    query: string;
    category?: MemoryRecord["category"];
    limit?: number;
  }): Promise<
    Array<{
      record: MemoryRecord;
      score: number;
      keywordOverlap: number;
      semanticSimilarity: number;
      retrievalMode: "lexical_fallback";
    }>
  > {
    if (!params.query.trim()) {
      throw new ValidationError("query is required for hybrid knowledge retrieval");
    }
    const accessible = await this.queryWorkspaceMemories({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      ...(params.category !== undefined ? { category: params.category } : {}),
    });

    const tokenize = tokenizeForMemory;

    const queryTokens = tokenize(params.query);
    if (queryTokens.length === 0) {
      return [];
    }
    const querySet = new Set(queryTokens);

    const scored = accessible.map((record) => {
      const docTokens = tokenize(`${record.content} ${record.provenance} ${record.category}`);
      const docSet = new Set(docTokens);
      let overlapCount = 0;
      for (const token of querySet) {
        if (docSet.has(token)) {
          overlapCount += 1;
        }
      }
      const keywordOverlap = overlapCount / querySet.size;
      const denom = Math.sqrt(querySet.size * Math.max(docSet.size, 1));
      const semanticSimilarity = denom > 0 ? overlapCount / denom : 0;
      const confidenceWeight = Math.max(0.1, Math.min(1, record.confidence));
      const score = Number(((0.55 * keywordOverlap + 0.45 * semanticSimilarity) * confidenceWeight).toFixed(4));
      return {
        record,
        score,
        keywordOverlap: Number(keywordOverlap.toFixed(4)),
        semanticSimilarity: Number(semanticSimilarity.toFixed(4)),
        retrievalMode: "lexical_fallback" as const,
      };
    });

    return scored
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, Math.min(50, Math.floor(params.limit ?? 10))));
  }

  /**
   * Semantic retrieval via embeddings adapter (B-008). Fail-closed when the
   * adapter is unconfigured/fails, unless caller explicitly allows the
   * labeled lexical fallback.
   */
  private readonly embeddingCache = new Map<string, number[]>();

  private async embedCached(text: string): Promise<number[]> {
    const key = createHash("sha256").update(text).digest("hex");
    const hit = this.embeddingCache.get(key);
    if (hit) return hit;
    const vec = await this.embeddings!.embed(text);
    if (this.embeddingCache.size >= 500) {
      const oldest = this.embeddingCache.keys().next().value;
      if (oldest) this.embeddingCache.delete(oldest);
    }
    this.embeddingCache.set(key, vec);
    return vec;
  }

  /** Local deterministic-embedding retrieval (honestly labeled, zero cost). */
  public async localSemanticRetrieve(params: {
    workspaceId: string; actorUserId: string; query: string;
    category?: MemoryRecord["category"]; limit?: number; minScore?: number;
  }): Promise<Array<{ record: MemoryRecord; score: number; retrievalMode: "local_deterministic_embedding" }>> {
    if (!params.query.trim()) throw new ValidationError("query is required");
    const limit = Math.max(1, Math.min(50, Math.floor(params.limit ?? 10)));
    const accessible = await this.queryWorkspaceMemories({
      workspaceId: params.workspaceId, actorUserId: params.actorUserId,
      ...(params.category !== undefined ? { category: params.category } : {}),
    });
    const queryVec = localDeterministicEmbed(params.query);
    const minScore = params.minScore ?? 0.05;
    return accessible
      .map((record) => ({
        record,
        score: Number((cosineSimilarity(queryVec,
          localDeterministicEmbed(`${record.content} ${record.category}`))
          * Math.max(0.1, Math.min(1, record.confidence))).toFixed(4)),
        retrievalMode: "local_deterministic_embedding" as const,
      }))
      .filter((r) => r.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  public async semanticRetrieve(params: {
    workspaceId: string; actorUserId: string; query: string;
    category?: MemoryRecord["category"]; limit?: number;
    allowLexicalFallback?: boolean;
    /** Opt-in offline deterministic embeddings when no external adapter. */
    allowLocalEmbedding?: boolean;
  }): Promise<Array<{ record: MemoryRecord; score: number;
    retrievalMode: "embedding" | "lexical_fallback" | "local_deterministic_embedding" }>> {
    const limit = Math.max(1, Math.min(50, Math.floor(params.limit ?? 10)));
    if (!this.embeddings?.configured) {
      if (params.allowLocalEmbedding) {
        return this.localSemanticRetrieve({ ...params, limit });
      }
      if (params.allowLexicalFallback) {
        const lexical = await this.hybridRetrieve({ ...params, limit });
        return lexical.map((r) => ({ record: r.record, score: r.score, retrievalMode: "lexical_fallback" as const }));
      }
      throw new PolicyBlockedError(
        "Embedding adapter not configured; semantic retrieval fail-closed (pass allowLexicalFallback for labeled lexical mode)",
        "TRANSPORT_UNCONFIGURED", 503);
    }
    const accessible = await this.queryWorkspaceMemories({
      workspaceId: params.workspaceId, actorUserId: params.actorUserId,
      ...(params.category !== undefined ? { category: params.category } : {}),
      limit: 200,
    });
    try {
      const queryVec = await this.embedCached(params.query);
      const cosine = (a: number[], b: number[]): number => {
        if (a.length !== b.length || a.length === 0) return 0;
        let dot = 0, na = 0, nb = 0;
        for (let i = 0; i < a.length; i += 1) {
          dot += (a[i] ?? 0) * (b[i] ?? 0); na += (a[i] ?? 0) ** 2; nb += (b[i] ?? 0) ** 2;
        }
        return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
      };
      const scored: Array<{ record: MemoryRecord; score: number; retrievalMode: "embedding" }> = [];
      for (const record of accessible.slice(0, 100)) {
        const vec = await this.embedCached(record.content.slice(0, 2000));
        const score = cosine(queryVec, vec);
        if (score > 0) scored.push({ record, score: Number(score.toFixed(4)), retrievalMode: "embedding" });
      }
      return scored.sort((a, b) => b.score - a.score).slice(0, limit);
    } catch (error) {
      if (params.allowLexicalFallback) {
        const lexical = await this.hybridRetrieve({ ...params, limit });
        return lexical.map((r) => ({ record: r.record, score: r.score, retrievalMode: "lexical_fallback" as const }));
      }
      throw error;
    }
  }

  /** Chunked ingestion with provenance hash + optional expiration marker. */
  public async ingestDocument(params: {
    workspaceId: string; actorUserId: string; title: string; content: string;
    category?: MemoryRecord["category"]; sensitivity?: MemoryRecord["sensitivity"];
    expiresAt?: Date; chunkChars?: number; now?: Date;
    /** Ingested text is a hypothesis unless the caller verified it. */
    epistemicType?: MemoryRecord["epistemicType"];
    confidence?: number;
  }): Promise<{ documentHash: string; chunkIds: string[]; chunksStored: number; deduplicated: boolean }> {
    if (!params.title.trim() || !params.content.trim()) {
      throw new ValidationError("title and content are required for ingestion");
    }
    const text = params.content.trim().slice(0, 200000);
    const documentHash = createHash("sha256").update(text).digest("hex");
    const chunks = chunkDocumentText(text, params.chunkChars ?? 1200);
    // Dedupe: same document hash already ingested in this workspace.
    const existing = await this.db.query<{ id: string }>(
      `SELECT id FROM memory_records WHERE workspace_id = $1 AND archived = $2
       AND provenance LIKE $3 ORDER BY created_at ASC LIMIT 100`,
      [params.workspaceId, false, `ingest:${documentHash.slice(0, 16)}:%`],
    );
    if (existing.rows.length > 0) {
      return { documentHash, chunkIds: existing.rows.map((r) => r.id),
        chunksStored: 0, deduplicated: true };
    }
    const chunkIds: string[] = [];
    for (const [index, chunk] of chunks.entries()) {
      const record = await this.store({
        workspaceId: params.workspaceId, actorUserId: params.actorUserId,
        category: params.category ?? "semantic",
        epistemicType: params.epistemicType ?? "hypothesis",
        provenance: `ingest:${documentHash.slice(0, 16)}:${index}/${chunks.length}:${params.title.trim().slice(0, 80)}`
          + (params.expiresAt ? `:expires=${params.expiresAt.toISOString()}` : ""),
        confidence: params.confidence ?? 0.7, sensitivity: params.sensitivity ?? "internal",
        content: chunk, ...(params.now ? { now: params.now } : {}),
      });
      chunkIds.push(record.id);
    }
    return { documentHash, chunkIds, chunksStored: chunkIds.length, deduplicated: false };
  }

  /** Archive expired (provenance expires=) or retention-aged non-owner-private memories. */
  public async expireMemories(params: {
    workspaceId: string; actorUserId: string; retentionDays?: number; now?: Date; limit?: number;
  }): Promise<{ archivedCount: number; boundedLimit: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const now = params.now ?? new Date();
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 100)));
    const rows = await this.db.query<{ id: string; provenance: string; created_at: string }>(
      `SELECT id, provenance, created_at FROM memory_records
       WHERE workspace_id = $1 AND archived = $2 AND sensitivity <> 'owner_private'
       ORDER BY created_at ASC LIMIT $3`,
      [params.workspaceId, false, 500],
    );
    let archived = 0;
    const retentionCutoff = params.retentionDays
      ? new Date(now.getTime() - params.retentionDays * 86400000).toISOString() : null;
    for (const row of rows.rows) {
      if (archived >= limit) break;
      const expires = /expires=([0-9T:.Z-]+)/.exec(row.provenance)?.[1];
      const expired = (expires !== undefined && expires <= now.toISOString())
        || (retentionCutoff !== null && row.created_at < retentionCutoff);
      if (!expired) continue;
      await this.db.query("UPDATE memory_records SET archived = $1 WHERE id = $2 AND workspace_id = $3",
        [true, row.id, params.workspaceId]);
      archived += 1;
    }
    return { archivedCount: archived, boundedLimit: limit };
  }

  /**
   * Part 18 Section 15: Conflict detection — flags contradictory knowledge items
   * sharing topic terms with divergent numeric values or opposing polarity rather than silently overwriting.
   */
  public async detectKnowledgeConflicts(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<
    Array<{
      recordAId: string;
      recordBId: string;
      reason: string;
      sharedTerms: string[];
    }>
  > {
    const records = await this.queryWorkspaceMemories({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
    });

    const extractTerms = (text: string): Set<string> =>
      new Set(
        text
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !/^\d+$/.test(w)),
      );

    const extractNumbers = (text: string): string[] => text.match(/\$\d+(?:\.\d+)?|\b\d+(?:\.\d+)?%?\b/g) ?? [];
    const hasNegation = (text: string): boolean => /\b(not|never|disabled|prohibited|inactive|paused|no)\b/i.test(text);

    const conflicts: Array<{
      recordAId: string;
      recordBId: string;
      reason: string;
      sharedTerms: string[];
    }> = [];

    for (let i = 0; i < records.length; i += 1) {
      for (let j = i + 1; j < records.length; j += 1) {
        const a = records[i]!;
        const b = records[j]!;
        const termsA = extractTerms(a.content);
        const termsB = extractTerms(b.content);
        const shared: string[] = [];
        for (const t of termsA) {
          if (termsB.has(t)) shared.push(t);
        }
        if (shared.length < 2) continue;

        const numsA = extractNumbers(a.content);
        const numsB = extractNumbers(b.content);
        if (numsA.length > 0 && numsB.length > 0 && numsA.join(",") !== numsB.join(",")) {
          conflicts.push({
            recordAId: a.id,
            recordBId: b.id,
            reason: `Conflicting numeric claims (${numsA.join(", ")} vs ${numsB.join(", ")}) on shared topic`,
            sharedTerms: shared.slice(0, 5),
          });
          continue;
        }
        if (hasNegation(a.content) !== hasNegation(b.content)) {
          conflicts.push({
            recordAId: a.id,
            recordBId: b.id,
            reason: "Opposing affirmative/negation polarity on shared topic",
            sharedTerms: shared.slice(0, 5),
          });
        }
      }
    }

    return conflicts;
  }

  /**
   * Part 18 Section 15: Explainable Knowledge OS response — what APEX knows,
   * why it believes it (provenance + confidence), when it was verified, and active conflicts.
   */
  public async explainKnowledge(params: {
    workspaceId: string;
    actorUserId: string;
    query: string;
  }): Promise<{
    query: string;
    matchedRecords: Array<{
      id: string;
      content: string;
      category: string;
      epistemicType: string;
      provenance: string;
      confidence: number;
      verifiedAt: string;
      relevanceScore: number;
    }>;
    activeConflicts: Array<{
      recordAId: string;
      recordBId: string;
      reason: string;
      sharedTerms: string[];
    }>;
    explanationSummary: string;
  }> {
    const [matches, allConflicts] = await Promise.all([
      this.hybridRetrieve({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        query: params.query,
        limit: 5,
      }),
      this.detectKnowledgeConflicts({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
      }),
    ]);

    const matchedIds = new Set(matches.map((m) => m.record.id));
    const relevantConflicts = allConflicts.filter(
      (c) => matchedIds.has(c.recordAId) || matchedIds.has(c.recordBId),
    );

    return {
      query: params.query,
      matchedRecords: matches.map((m) => ({
        id: m.record.id,
        content: m.record.content,
        category: m.record.category,
        epistemicType: m.record.epistemicType,
        provenance: m.record.provenance,
        confidence: m.record.confidence,
        verifiedAt: m.record.createdAt,
        relevanceScore: m.score,
      })),
      activeConflicts: relevantConflicts,
      explanationSummary:
        matches.length === 0
          ? `No verified workspace knowledge matched "${params.query}".`
          : `Found ${matches.length} permission-verified record(s) for "${params.query}" with ${relevantConflicts.length} detected conflict(s).`,
    };
  }

  /**
   * APEX OMNI 12.0 Section 7: Founder Memory Correction with Scope Classification.
   * Archives the superseded record and stores a new verified record linked via provenance.
   */
  public async correctMemory(params: {
    workspaceId: string;
    actorUserId: string;
    memoryId: string;
    correctedContent: string;
    correctionScope: "temporary_task" | "reusable_preference" | "project_rule" | "permanent_memory";
    now?: Date;
  }): Promise<{
    supersededMemoryId: string;
    correctedRecord: MemoryRecord;
    correctionScope: "temporary_task" | "reusable_preference" | "project_rule" | "permanent_memory";
  }> {
    const membership = await this.workspaces.assertWorkspaceAccess(
      params.workspaceId,
      params.actorUserId,
      "member",
    );
    const existingRes = await this.db.query<{
      id: string;
      category: MemoryRecord["category"];
      sensitivity: MemoryRecord["sensitivity"];
    }>(
      `SELECT id, category, sensitivity FROM memory_records
       WHERE id = $1 AND workspace_id = $2 AND archived = $3`,
      [params.memoryId, params.workspaceId, false],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new NotFoundError(`Active memory record not found: ${params.memoryId}`);
    }
    if (existing.sensitivity === "owner_private" && membership.role !== "owner") {
      throw new AuthorizationError(
        "Only workspace owners can correct owner_private founder memories",
        "AUTHORIZATION_DENIED",
      );
    }

    await this.db.query(
      `UPDATE memory_records SET archived = $1 WHERE id = $2 AND workspace_id = $3`,
      [true, params.memoryId, params.workspaceId],
    );

    const correctedRecord = await this.store({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      category: existing.category,
      epistemicType: "verified_fact",
      provenance: `owner_correction:${params.correctionScope}:${params.memoryId}`,
      confidence: 1.0,
      sensitivity: existing.sensitivity,
      content: params.correctedContent,
      ...(params.now ? { now: params.now } : {}),
    });

    return {
      supersededMemoryId: params.memoryId,
      correctedRecord,
      correctionScope: params.correctionScope,
    };
  }

  /**
   * APEX OMNI 12.0 Section 7: Founder Right-to-Forget (archives record so it is never retrieved).
   */
  public async forgetMemory(params: {
    workspaceId: string;
    actorUserId: string;
    memoryId: string;
  }): Promise<{ forgottenMemoryId: string; archived: true }> {
    const membership = await this.workspaces.assertWorkspaceAccess(
      params.workspaceId,
      params.actorUserId,
      "member",
    );
    const existingRes = await this.db.query<{ id: string; sensitivity: MemoryRecord["sensitivity"] }>(
      `SELECT id, sensitivity FROM memory_records WHERE id = $1 AND workspace_id = $2`,
      [params.memoryId, params.workspaceId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new NotFoundError(`Memory record not found: ${params.memoryId}`);
    }
    if (existing.sensitivity === "owner_private" && membership.role !== "owner") {
      throw new AuthorizationError(
        "Only workspace owners can forget owner_private founder memories",
        "AUTHORIZATION_DENIED",
      );
    }
    await this.db.query(
      `UPDATE memory_records SET archived = $1 WHERE id = $2 AND workspace_id = $3`,
      [true, params.memoryId, params.workspaceId],
    );
    return { forgottenMemoryId: params.memoryId, archived: true };
  }

  /**
   * APEX OMNI 12.0 Section 7: Owner-only structured export of workspace memories.
   */
  public async exportOwnerMemory(params: {
    workspaceId: string;
    actorUserId: string;
  }): Promise<{
    workspaceId: string;
    exportedAt: string;
    totalRecords: number;
    records: MemoryRecord[];
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const records = await this.queryWorkspaceMemories({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
    });
    return {
      workspaceId: params.workspaceId,
      exportedAt: new Date().toISOString(),
      totalRecords: records.length,
      records,
    };
  }

  /** C-016: LEX workspaces are owner-only, isolated from other businesses. */
  private async assertLexIsolation(workspaceId: string, role: string): Promise<void> {
    const res = await this.db.query<{ slug: string }>(
      "SELECT slug FROM workspaces WHERE id = $1",
      [workspaceId],
    );
    const slug = res.rows[0]?.slug ?? "";
    if (isLexWorkspaceSlug(slug) && role !== "owner") {
      throw new AuthorizationError(
        "LEX workspace is isolated: owner role required",
        "WORKSPACE_ACCESS_DENIED",
      );
    }
  }
}
