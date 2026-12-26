import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { SocialPublicationCalendarSchema, type SocialPublicationCalendar } from "@triapp/contracts";
import { publicationReadbackMatches } from "../cinema/cinema-service.js";
import type { DatabaseClient } from "../../db/types.js";
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../../errors/app-error.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

/**
 * Frontend-completion phone read/write slice (BT-01..BT-21 server side).
 * Every method reads the authoritative tables that already exist; where a
 * provider is not commissioned (YouTube OAuth, Firebase, object storage,
 * personal connectors) the reply states that fail-closed instead of
 * inventing sync, delivery or metrics. Signed links are short-lived HMAC
 * tokens over the existing auth secret; without a secret they are refused.
 */
export interface PhoneServiceConfig {
  signingSecret?: string | undefined;
  youtubeConfigured?: boolean;
  firebaseConfigured?: boolean;
}

type Row = Record<string, unknown>;
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const sn = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const n = (v: unknown): number => Number(v ?? 0);
const b = (v: unknown): boolean => v === true || v === 1 || v === "1" || v === "true";
const json = (v: unknown, fallback: unknown): unknown => {
  if (typeof v !== "string") return v ?? fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};

export class PhoneReadService {
  public constructor(
    private readonly db: DatabaseClient,
    private readonly workspaces: WorkspaceService,
    private readonly config: PhoneServiceConfig = {},
  ) {}

  private async viewer(workspaceId: string, actorUserId: string): Promise<void> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "viewer");
  }
  private async member(workspaceId: string, actorUserId: string): Promise<void> {
    await this.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "member");
  }

  // BT-02 remainder: steps/agent/cost/inspection evidence for one mission.
  public async missionExtras(params: { workspaceId: string; missionId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const mission = await this.db.query<Row>(
      "SELECT id, project_id FROM missions WHERE id = $1 AND workspace_id = $2",
      [params.missionId, params.workspaceId],
    );
    if (!mission.rows[0]) throw new NotFoundError("Mission not found in workspace");
    const projectId = s(mission.rows[0].project_id);
    const inspections = await this.db.query<Row>(
      `SELECT id, target_type, target_id, inspector, passed, critical_defects_json, evidence_summary, inspected_at
       FROM quality_inspections WHERE workspace_id = $1 AND target_id = $2 ORDER BY inspected_at DESC LIMIT 50`,
      [params.workspaceId, params.missionId],
    );
    const sessions = await this.db.query<Row>(
      `SELECT id, agent_role, status, updated_at FROM hermes_sessions
       WHERE workspace_id = $1 AND mission_id = $2 ORDER BY updated_at DESC LIMIT 20`,
      [params.workspaceId, params.missionId],
    );
    const usage = await this.db.query<Row>(
      `SELECT COALESCE(SUM(cost_cents),0) AS cost_cents, COALESCE(SUM(input_tokens),0) AS input_tokens,
              COALESCE(SUM(output_tokens),0) AS output_tokens, COUNT(*) AS calls
       FROM model_usage_logs WHERE workspace_id = $1 AND mission_id = $2`,
      [params.workspaceId, params.missionId],
    );
    const traces = await this.db.query<Row>(
      `SELECT id, agent_id, capability_id, status, cost_cents, duration_ms, evidence_ref, recorded_at
       FROM execution_traces WHERE workspace_id = $1 AND project_id = $2 ORDER BY recorded_at DESC LIMIT 50`,
      [params.workspaceId, projectId],
    );
    const jobs = await this.db.query<Row>(
      `SELECT id, job_type, status, estimated_cost_cents, leased_by, last_error, created_at, updated_at, payload_json
       FROM nexus_jobs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [params.workspaceId],
    );
    const steps = jobs.rows
      .filter((r) => {
        const p = json(r.payload_json, {}) as Row;
        return p.missionId === params.missionId || p.mission_id === params.missionId;
      })
      .map((r) => ({
        id: s(r.id), kind: s(r.job_type), status: s(r.status),
        estimatedCostCents: n(r.estimated_cost_cents), agentId: sn(r.leased_by),
        lastError: sn(r.last_error), createdAt: s(r.created_at), updatedAt: s(r.updated_at),
      }));
    const u = usage.rows[0] ?? {};
    return {
      steps,
      traces: traces.rows.map((r) => ({
        id: s(r.id), agentId: s(r.agent_id), capabilityId: s(r.capability_id), status: s(r.status),
        costCents: n(r.cost_cents), durationMs: n(r.duration_ms), evidenceRef: s(r.evidence_ref),
        recordedAt: s(r.recorded_at),
      })),
      agents: sessions.rows.map((r) => ({
        sessionId: s(r.id), agentRole: s(r.agent_role), status: s(r.status), updatedAt: s(r.updated_at),
      })),
      cost: {
        modelCostCents: n(u.cost_cents), inputTokens: n(u.input_tokens),
        outputTokens: n(u.output_tokens), modelCalls: n(u.calls),
        basis: "model_usage_logs for this mission only; absence is zero recorded, not zero spent elsewhere",
      },
      inspections: inspections.rows.map((r) => ({
        id: s(r.id), targetType: s(r.target_type), targetId: s(r.target_id), inspector: s(r.inspector),
        passed: b(r.passed), criticalDefects: json(r.critical_defects_json, []),
        evidenceSummary: s(r.evidence_summary), inspectedAt: s(r.inspected_at),
      })),
    };
  }

  // BT-07 remainder: trading + skills pause read-back (quant halts are
  // supplied by the route layer from QuantEmergencyControls.list()).
  public async pausedSkills(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT skill_id, version, name, department, lifecycle_state, updated_at FROM skill_packages
       WHERE workspace_id = $1 AND lifecycle_state IN ('PAUSED','REVOKED') ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      skillId: s(r.skill_id), version: s(r.version), name: s(r.name), department: s(r.department),
      lifecycleState: s(r.lifecycle_state), updatedAt: s(r.updated_at),
    }));
  }

  // BT-03/04 studio lists + evaluations.
  public async studioProjects(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, project_id, title, commercial_objective, status, budget_cap_cents, created_at, updated_at
       FROM creative_campaigns WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), projectId: sn(r.project_id), title: s(r.title),
      commercialObjective: s(r.commercial_objective), status: s(r.status),
      budgetCapCents: n(r.budget_cap_cents), createdAt: s(r.created_at), updatedAt: s(r.updated_at),
    }));
  }

  public async studioAssets(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const assets = await this.db.query<Row>(
      `SELECT id, asset_type, filename, mime_type, byte_size, sha256_checksum, version, created_at, updated_at
       FROM private_assets WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    const jobs = await this.db.query<Row>(
      `SELECT id, campaign_id, scene_id, provider, model, generation_type, status,
              estimated_cost_cents, actual_cost_cents, provider_job_ref, created_at, updated_at
       FROM media_generation_jobs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return {
      assets: assets.rows.map((r) => ({
        id: s(r.id), assetType: s(r.asset_type), filename: s(r.filename), mimeType: s(r.mime_type),
        byteSize: n(r.byte_size), sha256: s(r.sha256_checksum), version: n(r.version),
        createdAt: s(r.created_at), updatedAt: s(r.updated_at),
      })),
      mediaJobs: jobs.rows.map((r) => ({
        id: s(r.id), campaignId: s(r.campaign_id), sceneId: sn(r.scene_id), provider: s(r.provider),
        model: s(r.model), generationType: s(r.generation_type), status: s(r.status),
        estimatedCostCents: n(r.estimated_cost_cents),
        actualCostCents: r.actual_cost_cents === null ? null : n(r.actual_cost_cents),
        providerJobRef: sn(r.provider_job_ref), createdAt: s(r.created_at), updatedAt: s(r.updated_at),
      })),
    };
  }

  public async studioEvaluations(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, target_type, target_id, inspector, passed, critical_defects_json, evidence_summary, inspected_at
       FROM quality_inspections WHERE workspace_id = $1 AND target_type IN ('creative_asset','art_3d','digital_product')
       ORDER BY inspected_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), targetType: s(r.target_type), targetId: s(r.target_id), inspector: s(r.inspector),
      passed: b(r.passed), criticalDefects: json(r.critical_defects_json, []),
      evidenceSummary: s(r.evidence_summary), inspectedAt: s(r.inspected_at),
      scoresByCriterion: null,
      scoresNote: "per-criterion scores are not stored; only pass/defects/evidence are recorded",
    }));
  }

  private sign(payload: string): string {
    const secret = this.config.signingSecret;
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableError(
        "Signed links are uncommissioned: no server signing secret configured (fail-closed)",
      );
    }
    return createHmac("sha256", secret).update(payload).digest("hex");
  }

  public verifySignedToken(token: string): Row {
    const [body, sig] = token.split(".");
    if (!body || !sig) throw new ValidationError("Malformed signed token");
    const expected = this.sign(body);
    const a = Buffer.from(sig); const c = Buffer.from(expected);
    if (a.length !== c.length || !timingSafeEqual(a, c)) {
      throw new ValidationError("Signed token signature mismatch");
    }
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Row;
    if (typeof parsed.exp === "number" && parsed.exp < Math.floor(Date.now() / 1000)) {
      throw new ValidationError("Signed token expired");
    }
    return parsed;
  }

  private mintToken(claims: Row, ttlSeconds = 900): { token: string; expiresAt: string } {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const body = Buffer.from(JSON.stringify({ ...claims, exp }), "utf8").toString("base64url");
    return { token: `${body}.${this.sign(body)}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /** BT-03/BT-10 signed download: HMAC token naming one asset/package file. */
  public async signedDownload(params: {
    workspaceId: string; actorUserId: string; assetId?: string; kdpProjectId?: string; fileRole?: string;
  }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    if (params.assetId) {
      const res = await this.db.query<Row>(
        "SELECT id, filename, sha256_checksum, version FROM private_assets WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
        [params.assetId, params.workspaceId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError("Asset not found in workspace");
      const minted = this.mintToken({
        kind: "asset_download", workspaceId: params.workspaceId, assetId: params.assetId,
        version: n(row.version), sha256: s(row.sha256_checksum),
      });
      return {
        download: {
          kind: "asset", assetId: params.assetId, filename: s(row.filename),
          sha256: s(row.sha256_checksum), token: minted.token, expiresAt: minted.expiresAt,
          delivery: "token_only_object_storage_uncommissioned",
          note: "Token proves authorization for this exact asset version; byte delivery needs commissioned object storage.",
        },
      };
    }
    if (params.kdpProjectId) {
      const res = await this.db.query<Row>(
        `SELECT id, manifest, manifest_sha256, status FROM kdp_publication_packages
         WHERE workspace_id = $1 AND project_id = $2 ORDER BY created_at DESC LIMIT 1`,
        [params.workspaceId, params.kdpProjectId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError("KDP package not found in workspace");
      const manifest = json(row.manifest, {}) as Row;
      const files = Array.isArray(manifest.files) ? (manifest.files as Row[]) : [];
      const file = params.fileRole ? files.find((f) => f.role === params.fileRole) : files[0];
      if (!file) throw new NotFoundError("KDP package file not found");
      const minted = this.mintToken({
        kind: "kdp_download", workspaceId: params.workspaceId, projectId: params.kdpProjectId,
        packageId: s(row.id), fileRole: s(file.role), sha256: s(file.sha256),
      });
      return {
        download: {
          kind: "kdp_package_file", projectId: params.kdpProjectId, packageId: s(row.id),
          fileRole: s(file.role), filename: sn(file.filename), sha256: sn(file.sha256),
          manifestSha256: s(row.manifest_sha256), status: s(row.status),
          token: minted.token, expiresAt: minted.expiresAt,
          delivery: "token_only_object_storage_uncommissioned",
          note: "Manual KDP upload only; token authorizes this exact file hash, bytes need commissioned storage.",
        },
      };
    }
    throw new ValidationError("assetId or kdpProjectId is required");
  }

  /** BT-10 checklist persistence on the stored package row. */
  public async updateKdpChecklist(params: {
    workspaceId: string; actorUserId: string; projectId: string; step: string; done: boolean;
  }) {
    await this.member(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, checklist FROM kdp_publication_packages
       WHERE workspace_id = $1 AND project_id = $2 ORDER BY created_at DESC LIMIT 1`,
      [params.workspaceId, params.projectId],
    );
    const row = res.rows[0];
    if (!row) throw new NotFoundError("KDP package not found in workspace");
    const checklist = (json(row.checklist, []) as Row[]).map((item) =>
      item.step === params.step ? { ...item, done: params.done } : item);
    if (!checklist.some((item) => item.step === params.step)) {
      throw new NotFoundError("Checklist step not found on this package");
    }
    await this.db.query(
      "UPDATE kdp_publication_packages SET checklist = $1, updated_at = $2 WHERE id = $3",
      [JSON.stringify(checklist), new Date().toISOString(), s(row.id)],
    );
    return { projectId: params.projectId, packageId: s(row.id), checklist };
  }

  // BT-11 phone slice: GHL sync read-back from integration_sync_mappings.
  public async ghlSyncRecords(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, external_account_id, external_entity_type, internal_entity_id, external_entity_id,
              source_of_truth, last_known_version, sync_status, conflict_state, payload_checksum,
              last_synced_at, last_verified_at
       FROM integration_sync_mappings WHERE workspace_id = $1 AND external_provider = 'ghl'
       ORDER BY last_synced_at DESC LIMIT 200`,
      [params.workspaceId],
    );
    // Select a bounded calendar before joining evidence. The single query
    // reads schedule, current binding and immutable receipt in one snapshot.
    const calendar = await this.db.query<Row>(
      `WITH selected AS (
         SELECT id, workspace_id, campaign_id, channel, caption, ghl_account_ref,
                scheduled_for, timezone, status, external_post_id
         FROM publication_schedules WHERE workspace_id=$1
         ORDER BY CASE WHEN status='scheduled' THEN 0 ELSE 1 END,
                  CASE WHEN status='scheduled' THEN scheduled_for END ASC, scheduled_for DESC, id
         LIMIT 100
       )
       SELECT p.*, m.external_account_id, a.id AS evidence_id, a.metadata_json,
              a.created_at AS verified_at
       FROM selected p
       LEFT JOIN integration_sync_mappings m ON m.workspace_id=p.workspace_id
         AND m.external_provider='ghl' AND m.external_entity_type='social_post'
         AND m.internal_entity_id=p.id AND m.external_entity_id=p.external_post_id
         AND m.source_of_truth='ghl' AND m.sync_status IN ('pending_verification','synced')
       LEFT JOIN audit_logs a ON a.workspace_id=p.workspace_id AND a.resource_id=p.id
         AND a.resource_type='publication_schedule' AND a.action='cinema.publication.readback'
         AND a.outcome='allowed' AND a.actor_id='ghl-readback'
       ORDER BY CASE WHEN p.status='scheduled' THEN 0 ELSE 1 END,
                CASE WHEN p.status='scheduled' THEN p.scheduled_for END ASC, p.scheduled_for DESC, p.id`,
      [params.workspaceId],
    );
    const items = new Map<string, SocialPublicationCalendar["items"][number]>();
    for (const row of calendar.rows) {
      const id = s(row.id);
      const receipt = sn(row.external_post_id);
      const verified = row.status === "published" && !!receipt &&
        !!row.external_account_id && !!row.verified_at &&
        row.evidence_id === "cinema.publication.readback:" + createHash("sha256").update(receipt).digest("hex") &&
        publicationReadbackMatches(s(row.metadata_json), { externalPostId: receipt,
          locationId: s(row.external_account_id), accountId: s(row.ghl_account_ref),
          caption: s(row.caption), scheduledFor: s(row.scheduled_for) });
      if (!items.has(id) || verified) {
        items.set(id, {
          id, campaignId: s(row.campaign_id), channel: s(row.channel), caption: s(row.caption),
          accountRef: s(row.ghl_account_ref), scheduledFor: s(row.scheduled_for), timezone: s(row.timezone),
          status: s(row.status), externalPostId: receipt,
          readback: verified ? { state: "verified_published", verifiedAt: s(row.verified_at),
            scope: "provider_status_account_caption_schedule" } : { state: "unverified", verifiedAt: null, scope: null },
          mediaVerified: false, analyticsVerified: false,
        });
      }
    }
    const publicationCalendar = SocialPublicationCalendarSchema.parse({
      source: "stored_publication_state", limit: 100, items: Array.from(items.values()),
    });
    return {
      publicationCalendar,
      records: res.rows.map((r) => ({
        id: s(r.id), externalAccountId: s(r.external_account_id),
        externalEntityType: s(r.external_entity_type), internalEntityId: s(r.internal_entity_id),
        externalEntityId: s(r.external_entity_id), sourceOfTruth: s(r.source_of_truth),
        lastKnownVersion: n(r.last_known_version), syncStatus: s(r.sync_status),
        conflictState: sn(r.conflict_state), payloadChecksum: s(r.payload_checksum),
        lastSyncedAt: s(r.last_synced_at), lastVerifiedAt: sn(r.last_verified_at),
        readAfterWriteVerified: r.last_verified_at !== null && r.sync_status === "synced",
      })),
      honesty: "Rows are what TRIAPP wrote and verified locally; live GHL state needs commissioned credentials (Layer 13).",
    };
  }

  // BT-12 orders with payment/refund/delivery state.
  public async orders(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT o.id, o.product_id, o.customer_ref, o.amount_cents, o.status, o.external_payment_id,
              o.created_at, o.updated_at, e.status AS entitlement_status, e.granted_at,
              d.id AS delivery_id, d.artifact_count, d.delivered_at
       FROM orders o
       LEFT JOIN entitlements e ON e.order_id = o.id AND e.workspace_id = o.workspace_id
       LEFT JOIN delivery_records d ON d.order_id = o.id AND d.workspace_id = o.workspace_id
       WHERE o.workspace_id = $1 ORDER BY o.created_at DESC LIMIT 200`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), productId: s(r.product_id), customerRef: s(r.customer_ref),
      amountCents: n(r.amount_cents), status: s(r.status),
      paymentState: r.status === "pending_payment" ? "unpaid"
        : r.status === "refunded" ? "refunded"
        : r.status === "disputed" ? "disputed" : "processor_verified",
      externalPaymentId: sn(r.external_payment_id),
      entitlementStatus: sn(r.entitlement_status), entitlementGrantedAt: sn(r.granted_at),
      delivery: r.delivery_id ? {
        id: s(r.delivery_id), artifactCount: n(r.artifact_count), deliveredAt: s(r.delivered_at),
      } : null,
      createdAt: s(r.created_at), updatedAt: s(r.updated_at),
    }));
  }

  // BT-17 campaigns/brands/Shorts read-back.
  public async marketingCampaigns(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const revenue = await this.db.query<Row>(
      `SELECT id, business_id, name, channel, status, approval_id, created_at, updated_at
       FROM revenue_campaigns WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    const creative = await this.db.query<Row>(
      `SELECT id, title, commercial_objective, status, budget_cap_cents, created_at, updated_at
       FROM creative_campaigns WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return {
      revenueCampaigns: revenue.rows.map((r) => ({
        id: s(r.id), businessId: sn(r.business_id), name: s(r.name), channel: s(r.channel),
        status: s(r.status), approvalId: sn(r.approval_id),
        createdAt: s(r.created_at), updatedAt: s(r.updated_at),
      })),
      creativeCampaigns: creative.rows.map((r) => ({
        id: s(r.id), title: s(r.title), commercialObjective: s(r.commercial_objective),
        status: s(r.status), budgetCapCents: n(r.budget_cap_cents),
        createdAt: s(r.created_at), updatedAt: s(r.updated_at),
      })),
    };
  }

  public async marketingBrands(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, brand_name, positioning, voice_tone, palette_json, typography_json,
              prohibited_elements_json, approved_claims_json, created_at, updated_at
       FROM brand_profiles WHERE workspace_id = $1 LIMIT 20`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), brandName: s(r.brand_name), positioning: s(r.positioning), voiceTone: s(r.voice_tone),
      palette: json(r.palette_json, {}), typography: json(r.typography_json, {}),
      prohibitedElements: json(r.prohibited_elements_json, []),
      approvedClaims: json(r.approved_claims_json, []),
      createdAt: s(r.created_at), updatedAt: s(r.updated_at),
    }));
  }

  public async youtubeShorts(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, campaign_id, approved_asset_id, approved_asset_version, caption, scheduled_for, timezone, status
       FROM publication_schedules WHERE workspace_id = $1 AND channel = 'youtube_shorts'
       ORDER BY scheduled_for DESC LIMIT 100`,
      [params.workspaceId],
    );
    return {
      shorts: res.rows.map((r) => ({
        id: s(r.id), campaignId: s(r.campaign_id), approvedAssetId: s(r.approved_asset_id),
        approvedAssetVersion: n(r.approved_asset_version), caption: s(r.caption),
        scheduledFor: s(r.scheduled_for), timezone: s(r.timezone), status: s(r.status),
        uploadState: "not_uploaded_no_youtube_oauth_readback",
      })),
      honesty: "Schedules are local records; no upload or channel metric is claimed without YouTube OAuth.",
    };
  }

  // BT-18 customer/funnel lists (PII-minimal: email domain only in list).
  public async customers(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, full_name, normalized_email, acquisition_source, consent_status, journey_state,
              external_ghl_contact_id, ambiguous_merge_flagged, created_at, updated_at
       FROM customer_profiles WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 200`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), fullName: s(r.full_name),
      emailDomain: s(r.normalized_email).split("@")[1] ?? null,
      acquisitionSource: s(r.acquisition_source), consentStatus: s(r.consent_status),
      journeyState: s(r.journey_state), externalGhlContactId: sn(r.external_ghl_contact_id),
      ambiguousMergeFlagged: b(r.ambiguous_merge_flagged),
      createdAt: s(r.created_at), updatedAt: s(r.updated_at),
    }));
  }

  public async funnels(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, name, offer_code, funnel_url, checkout_configured, fulfillment_connected,
              mobile_verified, sandbox_checkout_verified, published, visitors_count,
              checkout_initiations, completed_purchases, payment_failures, version, created_at, updated_at
       FROM commercial_funnels WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), name: s(r.name), offerCode: s(r.offer_code), funnelUrl: s(r.funnel_url),
      checkoutConfigured: b(r.checkout_configured), fulfillmentConnected: b(r.fulfillment_connected),
      mobileVerified: b(r.mobile_verified), sandboxCheckoutVerified: b(r.sandbox_checkout_verified),
      published: b(r.published), visitorsCount: n(r.visitors_count),
      checkoutInitiations: n(r.checkout_initiations), completedPurchases: n(r.completed_purchases),
      paymentFailures: n(r.payment_failures), version: n(r.version),
      createdAt: s(r.created_at), updatedAt: s(r.updated_at),
    }));
  }

  // BT-20 storefront fields for products.
  public async storefront(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const products = await this.db.query<Row>(
      `SELECT id, code, name, price_cents, currency, checkout_enabled, stripe_price_id, created_at
       FROM products WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [params.workspaceId],
    );
    const listings = await this.db.query<Row>(
      `SELECT id, business_id, product_ref, external_id, status, listing_hash, updated_at
       FROM marketplace_listings WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 200`,
      [params.workspaceId],
    );
    const funnels = await this.db.query<Row>(
      `SELECT id, name, offer_code, funnel_url, checkout_configured, published
       FROM commercial_funnels WHERE workspace_id = $1 LIMIT 100`,
      [params.workspaceId],
    );
    const previews = await this.db.query<Row>(
      `SELECT id, filename, sha256_checksum FROM private_assets
       WHERE workspace_id = $1 AND deleted_at IS NULL AND metadata_json LIKE '%preview%' LIMIT 100`,
      [params.workspaceId],
    );
    return {
      products: products.rows.map((r) => ({
        id: s(r.id), code: s(r.code), name: s(r.name), priceCents: n(r.price_cents),
        currency: s(r.currency), checkoutEnabled: b(r.checkout_enabled),
        checkoutState: b(r.checkout_enabled) && r.stripe_price_id ? "configured_not_live_verified" : "closed",
        createdAt: s(r.created_at),
      })),
      listings: listings.rows.map((r) => ({
        id: s(r.id), businessId: sn(r.business_id), productRef: s(r.product_ref),
        externalId: sn(r.external_id), status: s(r.status), listingHash: s(r.listing_hash),
        storePageUrl: null, updatedAt: s(r.updated_at),
        storePageNote: "no live store URL is stored; external_id only after a verified listing",
      })),
      funnels: funnels.rows.map((r) => ({
        id: s(r.id), name: s(r.name), offerCode: s(r.offer_code), funnelUrl: s(r.funnel_url),
        checkoutConfigured: b(r.checkout_configured), published: b(r.published),
      })),
      previewAssets: previews.rows.map((r) => ({
        id: s(r.id), filename: s(r.filename), sha256: s(r.sha256_checksum),
        signedDownloadRoute: "/v1/studio/assets/signed-download",
      })),
    };
  }

  // BT-01 calendar/reminders: manual events only, sync honesty explicit.
  public async listCalendar(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT id, title, starts_at, ends_at, timezone, source, external_ref, last_synced_at,
              reminder_minutes_before, created_by, created_at, updated_at
       FROM calendar_events WHERE workspace_id = $1 AND deleted_at IS NULL
       ORDER BY starts_at ASC LIMIT 200`,
      [params.workspaceId],
    );
    return {
      events: res.rows.map((r) => ({
        id: s(r.id), title: s(r.title), startsAt: s(r.starts_at), endsAt: sn(r.ends_at),
        timezone: s(r.timezone), source: s(r.source), externalRef: sn(r.external_ref),
        lastSyncedAt: sn(r.last_synced_at),
        reminderMinutesBefore: r.reminder_minutes_before === null ? null : n(r.reminder_minutes_before),
        createdBy: s(r.created_by), createdAt: s(r.created_at), updatedAt: s(r.updated_at),
      })),
      sync: {
        state: "not_connected", provider: null, lastSyncedAt: null,
        note: "Manual TRI events only. No Google/Apple calendar is connected; nothing here is synced.",
      },
    };
  }

  public async createCalendarEvent(params: {
    workspaceId: string; actorUserId: string; title: string; startsAt: string;
    endsAt?: string; timezone?: string; reminderMinutesBefore?: number;
  }) {
    await this.member(params.workspaceId, params.actorUserId);
    if (!params.title.trim() || Number.isNaN(Date.parse(params.startsAt))) {
      throw new ValidationError("title and a valid startsAt are required");
    }
    const id = randomUUID(); const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO calendar_events
        (id, workspace_id, title, starts_at, ends_at, timezone, source, external_ref, last_synced_at,
         reminder_minutes_before, created_by, created_at, updated_at, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,'manual_tri',NULL,NULL,$7,$8,$9,$9,NULL)`,
      [id, params.workspaceId, params.title.trim(), new Date(params.startsAt).toISOString(),
       params.endsAt ? new Date(params.endsAt).toISOString() : null,
       params.timezone ?? "America/Bogota",
       params.reminderMinutesBefore ?? null, params.actorUserId, now],
    );
    return { id, title: params.title.trim(), startsAt: new Date(params.startsAt).toISOString(), source: "manual_tri", lastSyncedAt: null };
  }

  // BT-05 APEX threads.
  public async listThreads(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const res = await this.db.query<Row>(
      `SELECT t.id, t.title, t.created_by, t.created_at, t.updated_at,
              (SELECT COUNT(*) FROM apex_thread_messages m WHERE m.thread_id = t.id) AS message_count
       FROM apex_threads t WHERE t.workspace_id = $1 AND t.deleted_at IS NULL
       ORDER BY t.updated_at DESC LIMIT 100`,
      [params.workspaceId],
    );
    return res.rows.map((r) => ({
      id: s(r.id), title: s(r.title), createdBy: s(r.created_by),
      messageCount: n(r.message_count), createdAt: s(r.created_at), updatedAt: s(r.updated_at),
    }));
  }

  public async createThread(params: { workspaceId: string; actorUserId: string; title: string }) {
    await this.member(params.workspaceId, params.actorUserId);
    const id = randomUUID(); const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO apex_threads (id, workspace_id, title, created_by, created_at, updated_at, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$5,NULL)`,
      [id, params.workspaceId, params.title.trim() || "APEX", params.actorUserId, now],
    );
    return { id, title: params.title.trim() || "APEX", createdAt: now, updatedAt: now };
  }

  public async threadDetail(params: { workspaceId: string; actorUserId: string; threadId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const t = await this.db.query<Row>(
      "SELECT id, title, created_by, created_at, updated_at FROM apex_threads WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [params.threadId, params.workspaceId],
    );
    if (!t.rows[0]) throw new NotFoundError("Thread not found in workspace");
    const msgs = await this.db.query<Row>(
      `SELECT id, role, content, mission_id, created_at FROM apex_thread_messages
       WHERE thread_id = $1 AND workspace_id = $2 ORDER BY created_at ASC LIMIT 500`,
      [params.threadId, params.workspaceId],
    );
    const row = t.rows[0];
    return {
      thread: {
        id: s(row.id), title: s(row.title), createdBy: s(row.created_by),
        createdAt: s(row.created_at), updatedAt: s(row.updated_at),
      },
      messages: msgs.rows.map((r) => ({
        id: s(r.id), role: s(r.role), content: s(r.content),
        missionId: sn(r.mission_id), createdAt: s(r.created_at),
      })),
    };
  }

  public async appendThreadMessage(params: {
    workspaceId: string; actorUserId: string; threadId: string;
    role: "owner" | "apex" | "system"; content: string; missionId?: string | null;
  }) {
    await this.member(params.workspaceId, params.actorUserId);
    const t = await this.db.query<Row>(
      "SELECT id FROM apex_threads WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [params.threadId, params.workspaceId],
    );
    if (!t.rows[0]) throw new NotFoundError("Thread not found in workspace");
    const id = randomUUID(); const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO apex_thread_messages (id, thread_id, workspace_id, role, content, mission_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, params.threadId, params.workspaceId, params.role, params.content, params.missionId ?? null, now],
    );
    await this.db.query("UPDATE apex_threads SET updated_at = $1 WHERE id = $2", [now, params.threadId]);
    return { id, threadId: params.threadId, role: params.role, missionId: params.missionId ?? null, createdAt: now };
  }

  public async deleteThread(params: { workspaceId: string; actorUserId: string; threadId: string }) {
    await this.member(params.workspaceId, params.actorUserId);
    const res = await this.db.query(
      "UPDATE apex_threads SET deleted_at = $1 WHERE id = $2 AND workspace_id = $3 AND deleted_at IS NULL",
      [new Date().toISOString(), params.threadId, params.workspaceId],
    );
    if (res.rowCount === 0) throw new NotFoundError("Thread not found in workspace");
    return { id: params.threadId, deleted: true };
  }

  // BT-09 YouTube status, fail-closed without OAuth.
  public async youtubeStatus(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const plans = await this.db.query<Row>(
      "SELECT COUNT(*) AS c FROM youtube_production_plans WHERE workspace_id = $1",
      [params.workspaceId],
    );
    const configured = this.config.youtubeConfigured === true;
    return {
      connected: false,
      oauthConfigured: configured,
      state: configured ? "credentials_present_not_verified" : "uncommissioned_no_youtube_oauth",
      channel: null, uploads: null, metrics: null,
      plansCount: n(plans.rows[0]?.c),
      rightsLedger: "plans carry rightsValidated/licenseType; no platform rights read-back exists",
      note: "No channel connection, upload read-back or metric is claimed until OAuth is commissioned and verified.",
    };
  }

  // BT-13 signed upload intent + completion (hash-bound, metadata honest).
  public async createUploadIntent(params: {
    workspaceId: string; actorUserId: string; filename: string; mimeType: string;
    byteSize: number; sha256: string; purpose: string;
  }) {
    await this.member(params.workspaceId, params.actorUserId);
    if (!/^[a-f0-9]{64}$/i.test(params.sha256)) throw new ValidationError("sha256 must be 64 hex chars");
    if (params.byteSize < 0 || params.byteSize > 52_428_800) {
      throw new ValidationError("byteSize must be 0..50MiB for phone uploads");
    }
    const id = randomUUID(); const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO phone_upload_intents
        (id, workspace_id, owner_user_id, filename, mime_type, byte_size, sha256, purpose, status, asset_id, created_at, completed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'awaiting_bytes',NULL,$9,NULL)`,
      [id, params.workspaceId, params.actorUserId, params.filename, params.mimeType,
       params.byteSize, params.sha256.toLowerCase(), params.purpose, now],
    );
    const minted = this.mintToken({
      kind: "upload", workspaceId: params.workspaceId, intentId: id, sha256: params.sha256.toLowerCase(),
    });
    return {
      intentId: id, token: minted.token, expiresAt: minted.expiresAt, status: "awaiting_bytes",
      storage: "object_storage_uncommissioned_metadata_only",
      note: "Token authorizes completing this exact hash; byte storage needs commissioned object storage.",
    };
  }

  public async completeUpload(params: {
    workspaceId: string; actorUserId: string; intentId: string; token: string; sha256: string;
  }) {
    await this.member(params.workspaceId, params.actorUserId);
    const claims = this.verifySignedToken(params.token);
    if (claims.kind !== "upload" || claims.intentId !== params.intentId ||
        claims.workspaceId !== params.workspaceId) {
      throw new ValidationError("Upload token does not match this intent/workspace");
    }
    const res = await this.db.query<Row>(
      "SELECT id, workspace_id, owner_user_id, filename, mime_type, byte_size, sha256, purpose, status, asset_id, created_at, completed_at FROM phone_upload_intents WHERE id = $1 AND workspace_id = $2 AND owner_user_id = $3",
      [params.intentId, params.workspaceId, params.actorUserId],
    );
    const row = res.rows[0];
    if (!row) throw new NotFoundError("Upload intent not found");
    if (s(row.status) === "completed") {
      return { intentId: params.intentId, status: "completed", assetId: sn(row.asset_id), deduplicated: true };
    }
    if (s(row.sha256).toLowerCase() !== params.sha256.toLowerCase()) {
      throw new ConflictError("Uploaded bytes hash does not match the signed intent");
    }
    const assetId = randomUUID(); const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO private_assets
        (id, workspace_id, owner_user_id, asset_type, filename, mime_type, byte_size, sha256_checksum,
         storage_key, version, metadata_json, deleted_at, created_at, updated_at)
       VALUES ($1,$2,$3,'document',$4,$5,$6,$7,$8,1,$9,NULL,$10,$10)`,
      [assetId, params.workspaceId, params.actorUserId, s(row.filename), s(row.mime_type),
       n(row.byte_size), s(row.sha256), `sandbox-metadata-only/${params.intentId}`,
       JSON.stringify({ purpose: s(row.purpose), storage: "metadata_only_object_storage_uncommissioned" }), now],
    );
    await this.db.query(
      "UPDATE phone_upload_intents SET status = 'completed', asset_id = $1, completed_at = $2 WHERE id = $3",
      [assetId, now, params.intentId],
    );
    return { intentId: params.intentId, status: "completed", assetId, deduplicated: false,
      storage: "metadata_only_object_storage_uncommissioned" };
  }

  // BT-15 personal connectors, consent-scoped fail-closed.
  public async personalConnectors(params: { workspaceId: string; actorUserId: string }) {
    await this.viewer(params.workspaceId, params.actorUserId);
    const connector = (id: string, label: string) => ({
      id, label, state: "not_connected", consentScope: "owner_personal_only",
      lastSyncedAt: null, businessDataMixed: false,
    });
    return {
      connectors: [
        connector("personal_calendar", "Personal calendar"),
        connector("personal_inbox", "Personal inbox"),
        connector("personal_schedule", "Personal schedule"),
      ],
      quietHours: { start: "20:00", end: "06:00", source: "server_default_proactive_evaluator" },
      honesty: "No personal connector is commissioned; no personal data is read or synced.",
    };
  }

  // BT-08/21 push sending status, fail-closed.
  public async pushStatus(params: { actorUserId: string }) {
    const res = await this.db.query<Row>(
      "SELECT COUNT(*) AS c FROM device_push_tokens WHERE user_id = $1 AND status = 'registered_hash_only'",
      [params.actorUserId],
    );
    const configured = this.config.firebaseConfigured === true;
    return {
      registeredTokens: n(res.rows[0]?.c),
      sending: configured ? "firebase_configured_not_delivery_verified" : "uncommissioned_no_firebase_config",
      closedAppAlerts: false,
      callLikeRinging: false,
      note: "Tokens are hash-only; sending needs Firebase config + encrypted token store + Samsung delivery proof.",
    };
  }

  // BT-14 idempotency: claim/replay for phone mutations.
  public async idempotent<T>(params: {
    workspaceId: string; route: string; key?: string; requestBody: unknown;
    run: () => Promise<{ status: number; body: T }>;
  }): Promise<{ status: number; body: T; replayed: boolean }> {
    if (!params.key) {
      const out = await params.run();
      return { ...out, replayed: false };
    }
    if (params.key.length < 8 || params.key.length > 200) {
      throw new ValidationError("Idempotency-Key must be 8..200 chars");
    }
    const requestHash = createHash("sha256")
      .update(JSON.stringify(params.requestBody ?? null)).digest("hex");
    const existing = await this.db.query<Row>(
      `SELECT request_hash, response_status, response_json FROM phone_idempotency_keys
       WHERE workspace_id = $1 AND route = $2 AND idempotency_key = $3`,
      [params.workspaceId, params.route, params.key],
    );
    const row = existing.rows[0];
    if (row) {
      if (s(row.request_hash) !== requestHash) {
        throw new ConflictError("Idempotency-Key already used with a different request body");
      }
      return {
        status: n(row.response_status),
        body: json(row.response_json, {}) as T,
        replayed: true,
      };
    }
    const out = await params.run();
    await this.db.query(
      `INSERT INTO phone_idempotency_keys
        (id, workspace_id, route, idempotency_key, request_hash, response_status, response_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [randomUUID(), params.workspaceId, params.route, params.key, requestHash,
       out.status, JSON.stringify(out.body), new Date().toISOString()],
    ).catch(() => undefined); // concurrent duplicate: first writer wins, replay next time
    return { ...out, replayed: false };
  }
}
