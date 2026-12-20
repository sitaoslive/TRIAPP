/**
 * GROWTH G2 (§§10-11): persistent organizational intelligence policy layer.
 *
 * Layered entries (title -> summary -> evidence) with provenance, confidence,
 * timestamps and versions. Facts and hypotheses are strictly separated: a
 * hypothesis is never authoritative, and unverified assertions are flagged,
 * never silently promoted. Business isolation is enforced on every read and
 * search; cross-business access needs an explicit, unexpired authorization
 * issued by a human. Pure/deterministic, in-memory records only — durable
 * persistence (Supabase) wiring is a later integration step, not claimed here.
 * Does not replace knowledge/document-ingestion.ts (ingestion) or memory/.
 */
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";

export type KnowledgeKind = "fact" | "hypothesis" | "assertion";
export type VerificationStatus = "verified" | "unverified";
export type EntryStatus = "active" | "superseded";

export interface EvidenceRef {
  ref: string;
  kind: "source_document" | "measurement" | "transaction" | "observation" | "external_source";
  observedAtMs: number;
  /** Who/what produced the evidence; provenance, not a secret. */
  producedBy: string;
}

export interface Provenance {
  source: string;
  authorId: string;
  method: string;
  recordedAtMs: number;
}

export interface KnowledgeEntry {
  entryId: string;
  businessId: string;
  kind: KnowledgeKind;
  /** Layer 1: title. Layer 2: summary. Layer 3: evidence. */
  title: string;
  summary: string;
  evidence: readonly EvidenceRef[];
  provenance: Provenance;
  /** 0..1. Hypotheses/assertions may be low; facts require >= 0.8 + evidence. */
  confidence: number;
  verification: VerificationStatus;
  tags: readonly string[];
  version: number;
  supersedesEntryId: string | null;
  status: EntryStatus;
  createdAtMs: number;
  updatedAtMs: number;
  /** True only for verified facts. Hypotheses/assertions: always false. */
  authoritative: boolean;
  /** Unverified assertions (and unverified anything) are visibly flagged. */
  flagged: boolean;
  flagReason: string | null;
}

export interface CrossBusinessAuthorization {
  authorizationId: string;
  /** Human issuer; agents/workers cannot authorize cross-business reads. */
  authorizedBy: string;
  authorizerIsHuman: boolean;
  readerId: string;
  /** Businesses the reader may additionally read. */
  businessIds: readonly string[];
  expiresAtMs: number;
}

export interface KnowledgeReader {
  readerId: string;
  /** The reader's own business scope. */
  businessId: string;
  crossBusinessAuthorization?: CrossBusinessAuthorization | undefined;
  nowMs: number;
}

export type KnowledgeLayer = "title" | "summary" | "evidence";

export interface KnowledgeView {
  entryId: string;
  businessId: string;
  kind: KnowledgeKind;
  title: string;
  summary: string | null;
  evidence: readonly EvidenceRef[] | null;
  confidence: number;
  verification: VerificationStatus;
  authoritative: boolean;
  flagged: boolean;
  flagReason: string | null;
  tags: readonly string[];
  version: number;
  status: EntryStatus;
  provenance: Provenance;
  createdAtMs: number;
  updatedAtMs: number;
}

const FACT_MIN_CONFIDENCE = 0.8;

function requireNonEmpty(value: string, field: string): void {
  if (!value.trim()) throw new ValidationError(`${field} is required`);
}

function deriveFlags(kind: KnowledgeKind, verification: VerificationStatus): { authoritative: boolean; flagged: boolean; flagReason: string | null } {
  if (kind === "fact" && verification === "verified") {
    return { authoritative: true, flagged: false, flagReason: null };
  }
  if (kind === "hypothesis") {
    return { authoritative: false, flagged: true, flagReason: "hypothesis: not authoritative until verified with evidence" };
  }
  return { authoritative: false, flagged: true, flagReason: "unverified assertion: flagged, not authoritative" };
}

function validateEntryShape(input: {
  kind: KnowledgeKind; verification: VerificationStatus; confidence: number;
  evidence: readonly EvidenceRef[]; title: string; summary: string;
}): void {
  requireNonEmpty(input.title, "title");
  requireNonEmpty(input.summary, "summary");
  if (!(input.confidence >= 0 && input.confidence <= 1)) throw new ValidationError("confidence must be within 0..1");
  if (input.kind === "fact") {
    if (input.verification !== "verified") {
      throw new ValidationError("a fact must be verified; record unverified claims as assertion/hypothesis");
    }
    if (input.evidence.length === 0) throw new ValidationError("a fact requires at least one evidence reference");
    if (input.confidence < FACT_MIN_CONFIDENCE) {
      throw new ValidationError(`a fact requires confidence >= ${FACT_MIN_CONFIDENCE}; lower-confidence claims are hypotheses/assertions`);
    }
  }
  if (input.kind === "hypothesis" && input.verification === "verified") {
    throw new ValidationError("a verified hypothesis must be promoted to a fact with evidence, not stored as a verified hypothesis");
  }
}

export class OrganizationalKnowledge {
  private readonly entries = new Map<string, KnowledgeEntry>();

  public record(input: {
    entryId: string; businessId: string; kind: KnowledgeKind;
    title: string; summary: string; evidence?: readonly EvidenceRef[];
    provenance: Provenance; confidence: number; verification: VerificationStatus;
    tags?: readonly string[]; nowMs: number;
  }): KnowledgeEntry {
    requireNonEmpty(input.entryId, "entryId"); requireNonEmpty(input.businessId, "businessId");
    requireNonEmpty(input.provenance.source, "provenance.source");
    requireNonEmpty(input.provenance.authorId, "provenance.authorId");
    requireNonEmpty(input.provenance.method, "provenance.method");
    if (this.entries.has(input.entryId)) throw new ConflictError(`Duplicate knowledge entry: ${input.entryId}`);
    const evidence = input.evidence ?? [];
    validateEntryShape({ ...input, evidence });
    const flags = deriveFlags(input.kind, input.verification);
    const entry: KnowledgeEntry = {
      entryId: input.entryId, businessId: input.businessId, kind: input.kind,
      title: input.title, summary: input.summary, evidence: [...evidence],
      provenance: { ...input.provenance }, confidence: input.confidence,
      verification: input.verification, tags: [...(input.tags ?? [])],
      version: 1, supersedesEntryId: null, status: "active",
      createdAtMs: input.nowMs, updatedAtMs: input.nowMs, ...flags,
    };
    this.entries.set(entry.entryId, entry);
    return structuredClone(entry);
  }

  private mustGet(entryId: string): KnowledgeEntry {
    const e = this.entries.get(entryId);
    if (!e) throw new NotFoundError(`Knowledge entry not found: ${entryId}`);
    return e;
  }

  private assertReadable(entry: KnowledgeEntry, reader: KnowledgeReader): void {
    if (entry.businessId === reader.businessId) return;
    const auth = reader.crossBusinessAuthorization;
    if (!auth) {
      throw new AuthorizationError(
        `cross-business knowledge read rejected: entry belongs to ${entry.businessId}, reader scoped to ${reader.businessId}, no authorization`);
    }
    if (!auth.authorizerIsHuman) throw new AuthorizationError("cross-business authorization must be issued by a human");
    if (auth.readerId !== reader.readerId) throw new AuthorizationError("cross-business authorization is scoped to a different reader");
    if (auth.expiresAtMs <= reader.nowMs) throw new AuthorizationError("cross-business authorization expired");
    if (!auth.businessIds.includes(entry.businessId)) {
      throw new AuthorizationError(`cross-business authorization does not cover business ${entry.businessId}`);
    }
  }

  private view(entry: KnowledgeEntry, layer: KnowledgeLayer): KnowledgeView {
    return {
      entryId: entry.entryId, businessId: entry.businessId, kind: entry.kind,
      title: entry.title,
      summary: layer === "title" ? null : entry.summary,
      evidence: layer === "evidence" ? structuredClone(entry.evidence) : null,
      confidence: entry.confidence, verification: entry.verification,
      authoritative: entry.authoritative, flagged: entry.flagged, flagReason: entry.flagReason,
      tags: [...entry.tags], version: entry.version, status: entry.status,
      provenance: { ...entry.provenance }, createdAtMs: entry.createdAtMs, updatedAtMs: entry.updatedAtMs,
    };
  }

  public read(entryId: string, reader: KnowledgeReader, layer: KnowledgeLayer = "summary"): KnowledgeView {
    const entry = this.mustGet(entryId);
    this.assertReadable(entry, reader);
    return this.view(entry, layer);
  }

  /**
   * Authoritative read: only verified facts pass. Using a hypothesis or an
   * unverified assertion as a fact is rejected here, at the boundary.
   */
  public readAuthoritative(entryId: string, reader: KnowledgeReader): KnowledgeView {
    const entry = this.mustGet(entryId);
    this.assertReadable(entry, reader);
    if (!entry.authoritative) {
      throw new AuthorizationError(
        `entry ${entryId} is a ${entry.kind} (${entry.verification}) and is not authoritative; hypotheses/assertions cannot be used as facts`);
    }
    if (entry.status !== "active") throw new ConflictError(`entry ${entryId} is superseded; read the current version`);
    return this.view(entry, "evidence");
  }

  /**
   * Search within the reader's business (plus explicitly authorized
   * businesses). Isolation is enforced by construction: entries outside the
   * authorized scope are never returned, even if tags/query match.
   */
  public search(input: {
    reader: KnowledgeReader; tag?: string; query?: string;
    kind?: KnowledgeKind; authoritativeOnly?: boolean; includeSuperseded?: boolean;
    layer?: KnowledgeLayer;
  }): KnowledgeView[] {
    const { reader } = input;
    const authorizedBusinesses = new Set<string>([reader.businessId]);
    const auth = reader.crossBusinessAuthorization;
    if (auth) {
      // Validate the authorization itself before widening scope at all.
      if (!auth.authorizerIsHuman) throw new AuthorizationError("cross-business authorization must be issued by a human");
      if (auth.readerId !== reader.readerId) throw new AuthorizationError("cross-business authorization is scoped to a different reader");
      if (auth.expiresAtMs <= reader.nowMs) throw new AuthorizationError("cross-business authorization expired");
      for (const b of auth.businessIds) authorizedBusinesses.add(b);
    }
    const q = input.query?.trim().toLowerCase();
    return [...this.entries.values()]
      .filter((e) => authorizedBusinesses.has(e.businessId))
      .filter((e) => input.includeSuperseded === true || e.status === "active")
      .filter((e) => input.tag === undefined || e.tags.includes(input.tag))
      .filter((e) => input.kind === undefined || e.kind === input.kind)
      .filter((e) => input.authoritativeOnly !== true || e.authoritative)
      .filter((e) => !q || e.title.toLowerCase().includes(q) || e.summary.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.entryId.localeCompare(b.entryId))
      .map((e) => this.view(e, input.layer ?? "summary"));
  }

  /**
   * Supersede with a new version. The old entry stays in history, marked
   * superseded; business cannot change across versions.
   */
  public supersede(entryId: string, input: {
    newEntryId: string; kind: KnowledgeKind; title: string; summary: string;
    evidence?: readonly EvidenceRef[]; provenance: Provenance; confidence: number;
    verification: VerificationStatus; tags?: readonly string[]; nowMs: number;
    actorBusinessId: string;
  }): KnowledgeEntry {
    const old = this.mustGet(entryId);
    if (old.status !== "active") throw new ConflictError(`entry ${entryId} is already superseded`);
    if (input.actorBusinessId !== old.businessId) {
      throw new AuthorizationError("supersession cannot cross business isolation boundary");
    }
    if (this.entries.has(input.newEntryId)) throw new ConflictError(`Duplicate knowledge entry: ${input.newEntryId}`);
    const evidence = input.evidence ?? [];
    validateEntryShape({ ...input, evidence });
    const flags = deriveFlags(input.kind, input.verification);
    const entry: KnowledgeEntry = {
      entryId: input.newEntryId, businessId: old.businessId, kind: input.kind,
      title: input.title, summary: input.summary, evidence: [...evidence],
      provenance: { ...input.provenance }, confidence: input.confidence,
      verification: input.verification, tags: [...(input.tags ?? old.tags)],
      version: old.version + 1, supersedesEntryId: old.entryId, status: "active",
      createdAtMs: input.nowMs, updatedAtMs: input.nowMs, ...flags,
    };
    old.status = "superseded"; old.updatedAtMs = input.nowMs;
    this.entries.set(entry.entryId, entry);
    return structuredClone(entry);
  }

  /**
   * Promote a hypothesis to a fact ONLY with new evidence, verification and
   * sufficient confidence — as a new superseding version, preserving history.
   * There is no in-place relabeling of a hypothesis as a fact.
   */
  public promoteHypothesis(entryId: string, input: {
    newEntryId: string; evidence: readonly EvidenceRef[]; confidence: number;
    verifiedBy: string; nowMs: number; actorBusinessId: string;
  }): KnowledgeEntry {
    const old = this.mustGet(entryId);
    if (old.kind !== "hypothesis") throw new ValidationError(`only hypotheses can be promoted; entry ${entryId} is a ${old.kind}`);
    if (input.evidence.length === 0) throw new ValidationError("promoting a hypothesis to a fact requires evidence");
    requireNonEmpty(input.verifiedBy, "verifiedBy");
    if (input.verifiedBy === old.provenance.authorId) {
      throw new AuthorizationError("hypothesis author cannot verify their own hypothesis into a fact");
    }
    return this.supersede(entryId, {
      newEntryId: input.newEntryId, kind: "fact", title: old.title, summary: old.summary,
      evidence: input.evidence, confidence: input.confidence, verification: "verified",
      tags: old.tags, nowMs: input.nowMs, actorBusinessId: input.actorBusinessId,
      provenance: { source: old.provenance.source, authorId: input.verifiedBy, method: "hypothesis verification with evidence", recordedAtMs: input.nowMs },
    });
  }

  /** Full version history chain containing entryId (oldest first). */
  public history(entryId: string, reader: KnowledgeReader): KnowledgeView[] {
    let cursor = this.mustGet(entryId);
    this.assertReadable(cursor, reader);
    while (cursor.supersedesEntryId !== null) cursor = this.mustGet(cursor.supersedesEntryId);
    const chain: KnowledgeEntry[] = [cursor];
    for (;;) {
      const next = [...this.entries.values()].find((e) => e.supersedesEntryId === chain[chain.length - 1]!.entryId);
      if (!next) break;
      chain.push(next);
    }
    return chain.map((e) => this.view(e, "evidence"));
  }

  public stats(businessId: string): { facts: number; hypotheses: number; assertions: number; flagged: number; superseded: number } {
    const mine = [...this.entries.values()].filter((e) => e.businessId === businessId);
    return {
      facts: mine.filter((e) => e.kind === "fact" && e.status === "active").length,
      hypotheses: mine.filter((e) => e.kind === "hypothesis" && e.status === "active").length,
      assertions: mine.filter((e) => e.kind === "assertion" && e.status === "active").length,
      flagged: mine.filter((e) => e.flagged && e.status === "active").length,
      superseded: mine.filter((e) => e.status === "superseded").length,
    };
  }
}
