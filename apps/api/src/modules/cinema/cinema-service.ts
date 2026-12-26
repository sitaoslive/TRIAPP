import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient, QueryExecutor } from "../../db/types.js";
import { ConflictError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { GhlAdapter } from "../integrations/ghl-adapter.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type CampaignStatus =
  | "draft"
  | "researching"
  | "strategy_ready"
  | "concept_ready"
  | "script_ready"
  | "storyboard_ready"
  | "generating_images"
  | "inspecting_images"
  | "generating_video"
  | "editing"
  | "inspecting_final_media"
  | "awaiting_approval"
  | "approved"
  | "scheduled"
  | "publishing"
  | "published"
  | "measuring_performance"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled";

export type CinemaProvider = "openai_images" | "ltx_direct" | "elevenlabs";
export type MediaGenerationType =
  | "text_to_image"
  | "image_edit"
  | "text_to_video"
  | "image_to_video"
  | "narration";

export type PublicationChannel =
  | "instagram_reels"
  | "instagram_carousel"
  | "tiktok"
  | "youtube_shorts"
  | "facebook"
  | "linkedin";

export interface MediaJobRecord {
  id: string;
  workspaceId: string;
  campaignId: string;
  sceneId: string | null;
  provider: CinemaProvider;
  model: string;
  generationType: MediaGenerationType;
  idempotencyKey: string;
  estimatedCostCents: number;
  actualCostCents: number | null;
  reservationId: string | null;
  providerJobRef: string | null;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  resultAssetId: string | null;
  deduplicated: boolean;
}

export interface PublicationScheduleRecord {
  id: string;
  workspaceId: string;
  campaignId: string;
  channel: PublicationChannel;
  ghlAccountRef: string;
  approvedAssetId: string;
  approvedAssetVersion: number;
  caption: string;
  scheduledFor: string;
  timezone: string;
  status: "scheduled" | "publishing" | "published" | "failed" | "cancelled";
  externalPostId: string | null;
  deduplicated: boolean;
}

/** Readback proves only the fields actually observed, never media, reach or revenue. */
export function publicationReadbackMatches(
  metadataJson: string,
  snapshot: { externalPostId: string; accountId: string; caption: string; scheduledFor: string; locationId: string },
): boolean {
  try {
    const evidence = JSON.parse(metadataJson) as Record<string, unknown> | null;
    return evidence !== null && evidence.provider === "ghl" &&
      evidence.verificationScope === "provider_status_account_caption_schedule" &&
      typeof evidence.providerStatus === "string" && evidence.providerStatus.toLowerCase() === "published" &&
      evidence.externalPostId === snapshot.externalPostId && evidence.accountId === snapshot.accountId &&
      evidence.locationId === snapshot.locationId &&
      evidence.captionSha256 === createHash("sha256").update(snapshot.caption).digest("hex") &&
      typeof evidence.scheduledFor === "string" &&
      Date.parse(evidence.scheduledFor) === Date.parse(snapshot.scheduledFor);
  } catch {
    return false;
  }
}

/**
 * Prompt 04: Canonical Trinity Cinema Service.
 * Reuses WorkspaceService, FinancialGovernor, EmergencyControlsService, and EventOutboxService.
 * Strictly forbids fal.ai, blocks animating unapproved keyframes, and never marks scheduled as published.
 */
export class CinemaService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly financial: FinancialGovernor;
  private readonly emergency: EmergencyControlsService;
  private readonly outbox: EventOutboxService;
  private readonly ghl: Pick<GhlAdapter, "listSocialPosts" | "getConfiguredLocationId">;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    outbox: EventOutboxService;
    ghl: Pick<GhlAdapter, "listSocialPosts" | "getConfiguredLocationId">;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.outbox = deps.outbox;
    this.ghl = deps.ghl;
  }

  public async upsertBrandProfile(params: {
    workspaceId: string;
    actorUserId: string;
    brandName: string;
    positioning: string;
    voiceTone: string;
    palette: Record<string, string>;
    typography: Record<string, string>;
    prohibitedElements?: string[];
    approvedClaims?: string[];
    now?: Date;
  }): Promise<{ id: string; workspaceId: string; brandName: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO brand_profiles
        (id, workspace_id, brand_name, positioning, voice_tone, palette_json, typography_json,
         prohibited_elements_json, approved_claims_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (workspace_id) DO UPDATE SET
         brand_name = EXCLUDED.brand_name,
         positioning = EXCLUDED.positioning,
         voice_tone = EXCLUDED.voice_tone,
         palette_json = EXCLUDED.palette_json,
         typography_json = EXCLUDED.typography_json,
         prohibited_elements_json = EXCLUDED.prohibited_elements_json,
         approved_claims_json = EXCLUDED.approved_claims_json,
         updated_at = EXCLUDED.updated_at`,
      [
        id,
        params.workspaceId,
        params.brandName.trim(),
        params.positioning.trim(),
        params.voiceTone.trim(),
        JSON.stringify(params.palette),
        JSON.stringify(params.typography),
        JSON.stringify(params.prohibitedElements ?? []),
        JSON.stringify(params.approvedClaims ?? []),
        nowIso,
        nowIso,
      ],
    );
    return { id, workspaceId: params.workspaceId, brandName: params.brandName.trim() };
  }

  public async registerProductReference(params: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    materialNotes: string;
    dimensions?: Record<string, unknown>;
    preservationRules?: string[];
    assetId?: string | null;
    now?: Date;
  }): Promise<{ id: string; workspaceId: string; name: string }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO product_references
        (id, workspace_id, name, material_notes, dimensions_json, preservation_rules_json, asset_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        params.workspaceId,
        params.name.trim(),
        params.materialNotes.trim(),
        JSON.stringify(params.dimensions ?? {}),
        JSON.stringify(params.preservationRules ?? []),
        params.assetId ?? null,
        nowIso,
        nowIso,
      ],
    );
    return { id, workspaceId: params.workspaceId, name: params.name.trim() };
  }

  public async createCampaign(params: {
    workspaceId: string;
    actorUserId: string;
    projectId?: string | null;
    title: string;
    commercialObjective: string;
    budgetCapCents: number;
    visualBible?: Record<string, unknown>;
    script?: Record<string, unknown>;
    now?: Date;
  }): Promise<{ id: string; workspaceId: string; title: string; status: CampaignStatus }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (params.budgetCapCents < 0 || params.budgetCapCents > 500) {
      throw new ValidationError("Campaign budgetCapCents must be within USD $5/day (0..500 cents)");
    }
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO creative_campaigns
        (id, workspace_id, project_id, title, commercial_objective, status, budget_cap_cents,
         visual_bible_json, script_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, $8, $9, $10)`,
      [
        id,
        params.workspaceId,
        params.projectId ?? null,
        params.title.trim(),
        params.commercialObjective.trim(),
        params.budgetCapCents,
        JSON.stringify(params.visualBible ?? {}),
        JSON.stringify(params.script ?? {}),
        nowIso,
        nowIso,
      ],
    );
    return { id, workspaceId: params.workspaceId, title: params.title.trim(), status: "draft" };
  }

  public async transitionCampaignStatus(params: {
    workspaceId: string;
    campaignId: string;
    actorUserId: string;
    nextStatus: CampaignStatus;
    now?: Date;
  }): Promise<{ id: string; status: CampaignStatus }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const existing = await this.db.query<{ status: CampaignStatus }>(
      "SELECT status FROM creative_campaigns WHERE id = $1 AND workspace_id = $2",
      [params.campaignId, params.workspaceId],
    );
    const row = existing.rows[0];
    if (!row) {
      throw new NotFoundError(`Creative campaign not found: ${params.campaignId}`);
    }
    if (row.status === "completed" || row.status === "cancelled") {
      throw new ConflictError(`Cannot transition terminal campaign status '${row.status}'`);
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      "UPDATE creative_campaigns SET status = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4",
      [params.nextStatus, nowIso, params.campaignId, params.workspaceId],
    );
    return { id: params.campaignId, status: params.nextStatus };
  }

  public async addScene(params: {
    workspaceId: string;
    campaignId: string;
    actorUserId: string;
    sceneNumber: number;
    durationSeconds: number;
    imagePrompt: string;
    motionPrompt?: string;
    keyframeAssetId?: string | null;
    now?: Date;
  }): Promise<{ id: string; campaignId: string; sceneNumber: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO creative_scenes
        (id, workspace_id, campaign_id, scene_number, duration_seconds, image_prompt, motion_prompt,
         keyframe_asset_id, video_asset_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, 'draft', $9, $10)`,
      [
        id,
        params.workspaceId,
        params.campaignId,
        params.sceneNumber,
        params.durationSeconds,
        params.imagePrompt.trim(),
        (params.motionPrompt ?? "").trim(),
        params.keyframeAssetId ?? null,
        nowIso,
        nowIso,
      ],
    );
    return { id, campaignId: params.campaignId, sceneNumber: params.sceneNumber };
  }

  /**
   * Budget-gated, idempotent async media job submission (OpenAI Images / Direct LTX Video).
   * Enforces: NO fal.ai, emergency halt check, prepaid reservation, and SENTINEL keyframe gate for image_to_video.
   */
  public async submitMediaJob(params: {
    workspaceId: string;
    campaignId: string;
    sceneId?: string | null;
    actorUserId: string;
    provider: string;
    model: string;
    generationType: MediaGenerationType;
    idempotencyKey: string;
    prompt: string;
    estimatedCostCents: number;
    prepaidWalletVerified: boolean;
    keyframeAssetId?: string | null;
    now?: Date;
  }): Promise<MediaJobRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");

    if (
      params.provider !== "openai_images" &&
      params.provider !== "ltx_direct" &&
      params.provider !== "elevenlabs"
    ) {
      throw new ValidationError(
        `Provider '${params.provider}' is forbidden; Part 04 allows only openai_images, ltx_direct, or elevenlabs (no fal.ai).`,
      );
    }

    const campaign = await this.db.query<{ id: string }>(
      "SELECT id FROM creative_campaigns WHERE id = $1 AND workspace_id = $2",
      [params.campaignId, params.workspaceId],
    );
    if (!campaign.rows[0]) throw new NotFoundError("Creative campaign not found in workspace");
    if (params.sceneId) {
      const scene = await this.db.query<{ id: string }>(
        "SELECT id FROM creative_scenes WHERE id = $1 AND workspace_id = $2 AND campaign_id = $3",
        [params.sceneId, params.workspaceId, params.campaignId],
      );
      if (!scene.rows[0]) throw new NotFoundError("Creative scene not found in campaign");
    }
    if (!Number.isInteger(params.estimatedCostCents) || params.estimatedCostCents < 0) throw new ValidationError("invalid estimated cost");

    // Idempotent duplicate check BEFORE reserving additional budget
    const dup = await this.db.query<{
      id: string;
      campaign_id: string;
      scene_id: string | null;
      provider: CinemaProvider;
      model: string;
      generation_type: MediaGenerationType;
      idempotency_key: string;
      prompt: string;
      estimated_cost_cents: number | string;
      actual_cost_cents: number | string | null;
      reservation_id: string | null;
      provider_job_ref: string | null;
      status: MediaJobRecord["status"];
      result_asset_id: string | null;
    }>(
      `SELECT id, campaign_id, scene_id, provider, model, generation_type, idempotency_key,
              prompt, estimated_cost_cents, actual_cost_cents, reservation_id, provider_job_ref, status, result_asset_id
       FROM media_generation_jobs WHERE workspace_id = $1 AND idempotency_key = $2`,
      [params.workspaceId, params.idempotencyKey],
    );
    if (dup.rows[0]) {
      const r = dup.rows[0];
      if (r.campaign_id !== params.campaignId || r.scene_id !== (params.sceneId ?? null) ||
          r.provider !== params.provider || r.model !== params.model.trim() ||
          r.generation_type !== params.generationType || r.prompt !== params.prompt.trim() ||
          Number(r.estimated_cost_cents) !== params.estimatedCostCents) {
        throw new ConflictError("Cinema idempotency key already bound to a different generation request");
      }
      if (params.generationType === "image_to_video") {
        const event = await this.db.query<{ payload_json: string }>(
          "SELECT payload_json FROM event_outbox WHERE event_id = $1 AND workspace_id = $2",
          [`cinema.job.queued:${r.id}`, params.workspaceId],
        );
        const envelope = event.rows[0] ? JSON.parse(event.rows[0].payload_json) as { payload?: { approvedKeyframe?: { assetId?: string } } } : null;
        if (!params.keyframeAssetId || envelope?.payload?.approvedKeyframe?.assetId !== params.keyframeAssetId) {
          throw new ConflictError("Cinema idempotency key does not match a verified keyframe binding");
        }
      }
      return {
        id: r.id,
        workspaceId: params.workspaceId,
        campaignId: r.campaign_id,
        sceneId: r.scene_id,
        provider: r.provider,
        model: r.model,
        generationType: r.generation_type,
        idempotencyKey: r.idempotency_key,
        estimatedCostCents: Number(r.estimated_cost_cents),
        actualCostCents: r.actual_cost_cents !== null ? Number(r.actual_cost_cents) : null,
        reservationId: r.reservation_id,
        providerJobRef: r.provider_job_ref,
        status: r.status,
        resultAssetId: r.result_asset_id,
        deduplicated: true,
      };
    }

    let approvedKeyframe: { assetId: string; checksum: string; version: number; inspectionId: string } | null = null;
    // Section 20 & 24: Never animate uninspected or rejected keyframes
    if (params.generationType === "image_to_video") {
      if (!params.keyframeAssetId) {
        throw new ValidationError("image_to_video requires an approved keyframeAssetId");
      }
      const asset = await this.db.query<{ sha256_checksum: string; version: number }>(
        "SELECT sha256_checksum, version FROM private_assets WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND asset_type = 'image'",
        [params.keyframeAssetId, params.workspaceId],
      );
      if (!asset.rows[0]) throw new NotFoundError("Keyframe image not found in workspace");
      const insp = await this.db.query<{ id: string; passed: boolean | number }>(
        `SELECT id, passed FROM quality_inspections
         WHERE workspace_id = $1 AND target_type = 'creative_asset' AND target_id = $2
         ORDER BY inspected_at DESC, passed ASC, id DESC LIMIT 1`,
        [params.workspaceId, params.keyframeAssetId],
      );
      if (!insp.rows[0]?.passed) {
        throw new ConflictError("Keyframe image has not passed latest SENTINEL quality inspection; animation blocked.");
      }
      approvedKeyframe = { assetId: params.keyframeAssetId, checksum: asset.rows[0].sha256_checksum, version: Number(asset.rows[0].version), inspectionId: insp.rows[0].id };
    }

    if (params.estimatedCostCents > 0) {
      await this.emergency.assertNotHalted([
        { scopeType: "global_paid_execution", scopeId: "global" },
        { scopeType: "workspace", scopeId: params.workspaceId },
      ]);
    }

    let reservationId: string | null = null;
    if (params.estimatedCostCents > 0) {
      const res = await this.financial.reserveBudget({
        workspaceId: params.workspaceId,
        idempotencyKey: `cinema:${params.idempotencyKey}`,
        provider: params.provider,
        estimatedCostCents: params.estimatedCostCents,
        prepaidWalletVerified: params.prepaidWalletVerified,
        ...(params.now !== undefined ? { now: params.now } : {}),
      });
      reservationId = res.id;
    }

    const id = randomUUID();
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO media_generation_jobs
          (id, workspace_id, campaign_id, scene_id, provider, model, generation_type, idempotency_key,
           prompt, estimated_cost_cents, actual_cost_cents, reservation_id, provider_job_ref, status,
           result_asset_id, last_error, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL, $11, NULL, 'queued', NULL, NULL, $12, $13)`,
        [
          id,
          params.workspaceId,
          params.campaignId,
          params.sceneId ?? null,
          params.provider,
          params.model.trim(),
          params.generationType,
          params.idempotencyKey.trim(),
          params.prompt.trim(),
          params.estimatedCostCents,
          reservationId,
          nowIso,
          nowIso,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `cinema.job.queued:${id}`,
          workspaceId: params.workspaceId,
          eventType: "cinema.job.queued",
          payload: { jobId: id, provider: params.provider, generationType: params.generationType, campaignId: params.campaignId, sceneId: params.sceneId ?? null, approvedKeyframe },
          now,
        },
        tx,
      );
    });

    return {
      id,
      workspaceId: params.workspaceId,
      campaignId: params.campaignId,
      sceneId: params.sceneId ?? null,
      provider: params.provider,
      model: params.model.trim(),
      generationType: params.generationType,
      idempotencyKey: params.idempotencyKey.trim(),
      estimatedCostCents: params.estimatedCostCents,
      actualCostCents: null,
      reservationId,
      providerJobRef: null,
      status: "queued",
      resultAssetId: null,
      deduplicated: false,
    };
  }

  public async completeMediaJob(params: {
    workspaceId: string;
    jobId: string;
    providerJobRef: string;
    resultAssetId: string;
    actualCostCents: number;
    now?: Date;
  }): Promise<void> {
    const res = await this.db.query<{ reservation_id: string | null }>(
      "SELECT reservation_id FROM media_generation_jobs WHERE id = $1 AND workspace_id = $2",
      [params.jobId, params.workspaceId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Media job not found: ${params.jobId}`);
    }
    if (row.reservation_id) {
      await this.financial.commitReservation(
        params.workspaceId,
        row.reservation_id,
        params.actualCostCents,
      );
    }
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE media_generation_jobs
       SET status = 'succeeded', provider_job_ref = $1, result_asset_id = $2,
           actual_cost_cents = $3, updated_at = $4
       WHERE id = $5 AND workspace_id = $6`,
      [
        params.providerJobRef,
        params.resultAssetId,
        params.actualCostCents,
        nowIso,
        params.jobId,
        params.workspaceId,
      ],
    );
  }

  public async saveTimeline(params: {
    workspaceId: string;
    campaignId: string;
    actorUserId: string;
    version: number;
    tracks: Array<Record<string, unknown>>;
    exportSettings?: Record<string, unknown>;
    now?: Date;
  }): Promise<{ id: string; version: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO editable_timelines (id, workspace_id, campaign_id, version, tracks_json, export_settings_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        params.workspaceId,
        params.campaignId,
        params.version,
        JSON.stringify(params.tracks),
        JSON.stringify(params.exportSettings ?? {}),
        nowIso,
        nowIso,
      ],
    );
    return { id, version: params.version };
  }

  public async saveCarousel(params: {
    workspaceId: string;
    campaignId: string;
    actorUserId: string;
    title: string;
    version: number;
    slides: Array<{ index: number; headline: string; body: string; assetId?: string }>;
    now?: Date;
  }): Promise<{ id: string; version: number; slideCount: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (params.slides.length === 0) {
      throw new ValidationError("Carousel must include at least 1 editable slide");
    }
    const id = randomUUID();
    const nowIso = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `INSERT INTO carousel_compositions (id, workspace_id, campaign_id, title, version, slides_json, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7, $8)`,
      [
        id,
        params.workspaceId,
        params.campaignId,
        params.title.trim(),
        params.version,
        JSON.stringify(params.slides),
        nowIso,
        nowIso,
      ],
    );
    return { id, version: params.version, slideCount: params.slides.length };
  }

  /**
   * Part II Section 22: Advanced Carousel Factory — Single-Slide Regeneration.
   * Updates or regenerates one target slide without touching or regenerating other slides,
   * preserving visual continuity while incrementing carousel version and recording outbox audit.
   */
  public async regenerateCarouselSlide(params: {
    workspaceId: string;
    carouselId: string;
    actorUserId: string;
    slideIndex: number;
    headline: string;
    body: string;
    assetId?: string;
    now?: Date;
  }): Promise<{
    id: string;
    version: number;
    regeneratedSlideIndex: number;
    untouchedSlideCount: number;
    slides: Array<{ index: number; headline: string; body: string; assetId?: string }>;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "admin");
    if (!params.headline.trim() || !params.body.trim()) {
      throw new ValidationError("Slide headline and body are required");
    }
    const existingRes = await this.db.query<{
      id: string;
      version: number | string;
      slides_json: string;
    }>(
      `SELECT id, version, slides_json FROM carousel_compositions
       WHERE id = $1 AND workspace_id = $2`,
      [params.carouselId, params.workspaceId],
    );
    const row = existingRes.rows[0];
    if (!row) {
      throw new NotFoundError(`Carousel composition not found: ${params.carouselId}`);
    }

    const slides = JSON.parse(row.slides_json) as Array<{
      index: number;
      headline: string;
      body: string;
      assetId?: string;
    }>;
    const targetPos = slides.findIndex((s) => s.index === params.slideIndex);
    if (targetPos === -1) {
      throw new NotFoundError(
        `Slide index ${params.slideIndex} not found in carousel "${params.carouselId}"`,
      );
    }

    const updatedSlides = slides.map((slide, idx) =>
      idx === targetPos
        ? {
            index: slide.index,
            headline: params.headline.trim(),
            body: params.body.trim(),
            ...(params.assetId !== undefined
              ? { assetId: params.assetId }
              : slide.assetId !== undefined
                ? { assetId: slide.assetId }
                : {}),
          }
        : slide,
    );

    const nextVersion = Number(row.version) + 1;
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE carousel_compositions
         SET slides_json = $1, version = $2, updated_at = $3
         WHERE id = $4 AND workspace_id = $5`,
        [JSON.stringify(updatedSlides), nextVersion, nowIso, params.carouselId, params.workspaceId],
      );
      await this.outbox.enqueue(
        {
          eventId: `cinema.carousel.slide_regenerated:${params.carouselId}:v${nextVersion}:s${params.slideIndex}`,
          workspaceId: params.workspaceId,
          eventType: "cinema.carousel.slide_regenerated",
          payload: {
            carouselId: params.carouselId,
            slideIndex: params.slideIndex,
            version: nextVersion,
            untouchedSlideCount: updatedSlides.length - 1,
          },
          now,
        },
        tx,
      );
    });

    return {
      id: params.carouselId,
      version: nextVersion,
      regeneratedSlideIndex: params.slideIndex,
      untouchedSlideCount: updatedSlides.length - 1,
      slides: updatedSlides,
    };
  }

  /**
   * Sections 37–38 & 59: Governed GHL Publication Scheduler.
   * Schedules as 'scheduled' (NEVER 'published'), deduplicates by idempotencyKey,
   * and requires matching approved asset version.
   */
  public async schedulePublication(params: {
    workspaceId: string;
    campaignId: string;
    actorUserId: string;
    channel: PublicationChannel;
    ghlAccountRef: string;
    approvedAssetId: string;
    approvedAssetVersion: number;
    caption: string;
    scheduledForIso: string;
    timezone?: string;
    idempotencyKey: string;
    now?: Date;
  }): Promise<PublicationScheduleRecord> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");

    const key = params.idempotencyKey.trim();
    const account = params.ghlAccountRef.trim();
    const caption = params.caption.trim();
    const timezone = params.timezone ?? "America/New_York";
    if (!key || !account || !caption || !Number.isSafeInteger(params.approvedAssetVersion) || params.approvedAssetVersion < 1) {
      throw new ValidationError("Publication requires an account, caption, idempotency key and positive asset version");
    }
    if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(params.scheduledForIso) || !Number.isFinite(Date.parse(params.scheduledForIso))) {
      throw new ValidationError("scheduledForIso must be a valid date-time with an explicit offset");
    }
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      throw new ValidationError("Invalid publication timezone");
    }
    const scheduledFor = new Date(params.scheduledForIso).toISOString();
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const id = randomUUID();

    const find = async (tx: QueryExecutor): Promise<PublicationScheduleRecord | null> => {
      const result = await tx.query<{
        id: string; campaign_id: string; channel: PublicationChannel; ghl_account_ref: string;
        approved_asset_id: string; approved_asset_version: number | string; caption: string;
        scheduled_for: string; timezone: string; status: PublicationScheduleRecord["status"];
        external_post_id: string | null;
      }>(`SELECT id, campaign_id, channel, ghl_account_ref, approved_asset_id, approved_asset_version,
              caption, scheduled_for, timezone, status, external_post_id
       FROM publication_schedules WHERE workspace_id = $1 AND idempotency_key = $2`,
      [params.workspaceId, key]);
      const r = result.rows[0];
      if (!r) return null;
      if (r.campaign_id !== params.campaignId || r.channel !== params.channel ||
          r.ghl_account_ref !== account || r.approved_asset_id !== params.approvedAssetId ||
          Number(r.approved_asset_version) !== params.approvedAssetVersion || r.caption !== caption ||
          Date.parse(r.scheduled_for) !== Date.parse(scheduledFor) || r.timezone !== timezone) {
        throw new ConflictError("Publication idempotency key already binds different content or destination");
      }
      return {
        id: r.id, workspaceId: params.workspaceId, campaignId: r.campaign_id, channel: r.channel,
        ghlAccountRef: r.ghl_account_ref, approvedAssetId: r.approved_asset_id,
        approvedAssetVersion: Number(r.approved_asset_version), caption: r.caption,
        scheduledFor: r.scheduled_for, timezone: r.timezone, status: r.status,
        externalPostId: r.external_post_id, deduplicated: true,
      };
    };

    await this.emergency.assertExecutionNotHalted(params.workspaceId, { externalComms: true });
    return this.db.withTransaction(async (tx) => {
      const existing = await find(tx);
      if (existing) return existing;
      const campaign = await tx.query("SELECT id FROM creative_campaigns WHERE id = $1 AND workspace_id = $2",
        [params.campaignId, params.workspaceId]);
      if (!campaign.rows[0]) throw new NotFoundError("Campaign not found in workspace");
      const assetCheck = await tx.query<{ version: number | string }>(
        "SELECT version FROM private_assets WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
        [params.approvedAssetId, params.workspaceId]);
      if (!assetCheck.rows[0] || Number(assetCheck.rows[0].version) !== params.approvedAssetVersion) {
        throw new ConflictError("Approved asset version mismatch; an approval for one version cannot authorize modified content.");
      }
      const inserted = await tx.query(
        `INSERT INTO publication_schedules
          (id, workspace_id, campaign_id, channel, ghl_account_ref, approved_asset_id,
           approved_asset_version, caption, scheduled_for, timezone, idempotency_key,
           status, external_post_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'scheduled', NULL, $12, $13)
         ON CONFLICT (workspace_id, idempotency_key) DO NOTHING`,
        [id, params.workspaceId, params.campaignId, params.channel, account, params.approvedAssetId,
          params.approvedAssetVersion, caption, scheduledFor, timezone, key, nowIso, nowIso]);
      if (inserted.rowCount === 0) {
        const replay = await find(tx);
        if (!replay) throw new ConflictError("Concurrent publication schedule requires reconciliation");
        return replay;
      }
      await this.outbox.enqueue({
        eventId: `cinema.publication.scheduled:${id}`, workspaceId: params.workspaceId,
        eventType: "cinema.publication.scheduled", payload: { scheduleId: id, channel: params.channel, ghlAccountRef: account }, now,
      }, tx);
      return {
        id, workspaceId: params.workspaceId, campaignId: params.campaignId, channel: params.channel,
        ghlAccountRef: account, approvedAssetId: params.approvedAssetId,
        approvedAssetVersion: params.approvedAssetVersion, caption, scheduledFor, timezone,
        status: "scheduled", externalPostId: null, deduplicated: false,
      };
    });
  }

  /** Read-only provider reconciliation. A caller-supplied ID alone is never proof. */
  public async confirmPublished(params: {
    workspaceId: string;
    scheduleId: string;
    externalPostId: string;
    now?: Date;
  }): Promise<void> {
    const externalId = params.externalPostId.trim();
    if (!externalId) throw new ValidationError("externalPostId is required to confirm live publication");
    const result = await this.db.query<{
      ghl_account_ref: string; caption: string; scheduled_for: string;
      status: PublicationScheduleRecord["status"]; external_post_id: string | null;
    }>(`SELECT ghl_account_ref, caption, scheduled_for, status, external_post_id
       FROM publication_schedules WHERE id = $1 AND workspace_id = $2`, [params.scheduleId, params.workspaceId]);
    const row = result.rows[0];
    if (!row) throw new NotFoundError("Scheduled publication not found");
    if (!["scheduled", "publishing", "published"].includes(row.status) ||
        (row.external_post_id !== null && row.external_post_id !== externalId)) {
      throw new ConflictError("Publication state or external ID does not allow reconciliation");
    }
    const locationId = this.ghl.getConfiguredLocationId();
    if (!locationId) throw new PolicyBlockedError("GHL location is not configured", "TRANSPORT_UNCONFIGURED", 503);
    // Reuse the canonical owner-authorized GHL mapping; an arbitrary external ID
    // from a shared GHL location is not a business-scoped publication binding.
    const binding = await this.db.query(
      `SELECT id FROM integration_sync_mappings WHERE workspace_id=$1 AND external_provider='ghl'
       AND external_account_id=$2 AND external_entity_type='social_post' AND internal_entity_id=$3
       AND external_entity_id=$4 AND source_of_truth='ghl' AND sync_status IN ('pending_verification','synced')`,
      [params.workspaceId, locationId, params.scheduleId, externalId]);
    if (binding.rowCount !== 1) throw new ConflictError("Publication has no authorized GHL post binding in this workspace");
    const matches = (await this.ghl.listSocialPosts()).filter(post => post.id === externalId);
    const post = matches[0];
    if (matches.length !== 1 || !post || post.status?.toLowerCase() !== "published" ||
        post.accountIds?.length !== 1 || post.accountIds[0] !== row.ghl_account_ref ||
        post.summary !== row.caption || !post.scheduleDate ||
        Date.parse(post.scheduleDate) !== Date.parse(row.scheduled_for)) {
      throw new ConflictError("GHL publication readback did not verify the approved account, caption, schedule and published status");
    }
    const now = (params.now ?? new Date()).toISOString();
    const evidenceId = "cinema.publication.readback:" + createHash("sha256").update(externalId).digest("hex");
    await this.db.withTransaction(async (tx) => {
      // Lock the exact current binding before recording evidence; do not let a
      // mapping revoked during the remote read authorize publication.
      const currentBinding = await tx.query(
        `SELECT id FROM integration_sync_mappings WHERE workspace_id=$1 AND external_provider='ghl'
         AND external_account_id=$2 AND external_entity_type='social_post' AND internal_entity_id=$3
         AND external_entity_id=$4 AND source_of_truth='ghl' AND sync_status IN ('pending_verification','synced')` +
         (this.db.engine === "postgres" ? " FOR UPDATE" : ""),
        [params.workspaceId, locationId, params.scheduleId, externalId]);
      if (currentBinding.rowCount !== 1) throw new ConflictError("Publication binding changed during reconciliation");
      // A provider receipt can belong to only one publication across workspaces.
      await tx.query(
        `INSERT INTO audit_logs (id, workspace_id, actor_id, action, resource_type, resource_id, outcome, metadata_json, created_at)
         VALUES ($1,$2,'ghl-readback','cinema.publication.readback','publication_schedule',$3,'allowed',$4,$5)
         ON CONFLICT (id) DO NOTHING`,
        [evidenceId, params.workspaceId, params.scheduleId, JSON.stringify({
          provider: "ghl", externalPostId: externalId, accountId: row.ghl_account_ref, locationId,
          providerStatus: post.status, captionSha256: createHash("sha256").update(row.caption).digest("hex"),
          scheduledFor: row.scheduled_for, verificationScope: "provider_status_account_caption_schedule",
        }), now]);
      const evidence = await tx.query<{ workspace_id: string; resource_id: string; metadata_json: string }>(
        `SELECT workspace_id, resource_id, metadata_json FROM audit_logs WHERE id = $1
         AND actor_id='ghl-readback' AND action='cinema.publication.readback'
         AND resource_type='publication_schedule' AND outcome='allowed'`, [evidenceId]);
      const recorded = evidence.rows[0];
      if (recorded?.workspace_id !== params.workspaceId || recorded?.resource_id !== params.scheduleId ||
          !publicationReadbackMatches(recorded.metadata_json, {
            externalPostId: externalId, accountId: row.ghl_account_ref, caption: row.caption,
            scheduledFor: row.scheduled_for, locationId,
          })) {
        throw new ConflictError("Provider receipt already belongs to another publication or content version");
      }
      const res = await tx.query(
        `UPDATE publication_schedules
         SET status = 'published', external_post_id = $1, updated_at = $2
         WHERE id = $3 AND workspace_id = $4 AND status IN ('scheduled', 'publishing', 'published')
         AND (external_post_id IS NULL OR external_post_id = $1)
         AND ghl_account_ref=$6 AND caption=$7 AND scheduled_for=$8
         AND EXISTS (SELECT 1 FROM integration_sync_mappings m WHERE m.workspace_id=$4
           AND m.external_provider='ghl' AND m.external_account_id=$5
           AND m.external_entity_type='social_post' AND m.internal_entity_id=$3
           AND m.external_entity_id=$1 AND m.source_of_truth='ghl' AND m.sync_status IN ('pending_verification','synced'))`,
        [externalId, now, params.scheduleId, params.workspaceId, locationId,
          row.ghl_account_ref, row.caption, row.scheduled_for]);
      if (res.rowCount === 0) throw new ConflictError("Publication state changed during reconciliation");
    });
  }

  /**
   * Part IV Section 11: Independent Creative Quality Intelligence.
   * Deterministic media inspection verifying SHA-256 integrity, platform aspect ratio,
   * resolution, duration, audio clipping, captions, commercial claim safety, and bounded
   * regeneration limits (max 3 attempts; blocks infinite regeneration loops).
   */
  public async inspectCreativeMediaArtifact(params: {
    workspaceId: string;
    actorUserId: string;
    assetSha256: string;
    targetPlatform: "youtube_long" | "youtube_shorts" | "instagram_reels" | "carousel";
    widthPx: number;
    heightPx: number;
    durationSeconds: number;
    audioPeakDb: number;
    captionsSynchronized: boolean;
    claimCopy: string;
    regenerationAttempt: number;
  }): Promise<{
    passed: boolean;
    defects: string[];
    regenerationAllowed: boolean;
    maxRegenerations: 3;
    evaluatorId: "SENTINEL_MEDIA_QUALITY_V1";
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const maxRegenerations = 3 as const;
    const defects: string[] = [];

    if (!/^[a-f0-9]{64}$/i.test(params.assetSha256.trim())) {
      defects.push("invalid_file_sha256_integrity");
    }
    if (params.widthPx < 720 || params.heightPx < 720) {
      defects.push("resolution_below_minimum_hd_720p");
    }

    const ratio = params.heightPx > 0 ? params.widthPx / params.heightPx : 0;
    if (params.targetPlatform === "youtube_long" && Math.abs(ratio - 16 / 9) > 0.15) {
      defects.push("aspect_ratio_mismatch_expected_16_9");
    }
    if (
      (params.targetPlatform === "youtube_shorts" || params.targetPlatform === "instagram_reels") &&
      Math.abs(ratio - 9 / 16) > 0.12
    ) {
      defects.push("aspect_ratio_mismatch_expected_9_16");
    }
    if (params.targetPlatform === "youtube_shorts" && params.durationSeconds > 60) {
      defects.push("shorts_duration_exceeds_60s");
    }
    if (params.audioPeakDb > -0.5) {
      defects.push("audio_clipping_detected_above_minus_0_5_db");
    }
    if (params.targetPlatform !== "carousel" && !params.captionsSynchronized) {
      defects.push("missing_or_unsynced_captions");
    }
    if (/\b(guaranteed\s+(revenue|profit|10x)|100%\s+guaranteed\s+roi|cure\s+all)\b/i.test(params.claimCopy)) {
      defects.push("prohibited_unverified_commercial_claim");
    }

    const passed = defects.length === 0;
    const regenerationAllowed = !passed && params.regenerationAttempt < maxRegenerations;

    return {
      passed,
      defects,
      regenerationAllowed,
      maxRegenerations,
      evaluatorId: "SENTINEL_MEDIA_QUALITY_V1",
    };
  }
}
