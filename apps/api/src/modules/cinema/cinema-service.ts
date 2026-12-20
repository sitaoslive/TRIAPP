import { createHash, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { GhlRestV2Adapter } from "../integrations/external-adapters.js";
import type { PrivateAssetService } from "../assets/asset-service.js";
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

/** Stable owner approval target for the complete publication payload. */
export function publicationApprovalTarget(params: {
  campaignId: string; approvedAssetId: string; approvedAssetVersion: number;
  channel: PublicationChannel; ghlAccountRef: string; caption: string;
  scheduledForIso: string; timezone?: string;
}): string {
  const date = new Date(params.scheduledForIso);
  if (!Number.isFinite(date.getTime())) throw new ValidationError("Invalid publication date");
  return createHash("sha256").update(JSON.stringify([
    params.campaignId, params.approvedAssetId, params.approvedAssetVersion,
    params.channel, params.ghlAccountRef.trim(), params.caption.trim(),
    date.toISOString(), params.timezone ?? "America/New_York",
  ])).digest("hex");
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
  private readonly ghl: GhlRestV2Adapter;
  private readonly assets: PrivateAssetService;

  public constructor(deps: {
    ghl: GhlRestV2Adapter;
    assets: PrivateAssetService;
    db: DatabaseClient;
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    emergency: EmergencyControlsService;
    outbox: EventOutboxService;
  }) {
    this.ghl = deps.ghl;
    this.assets = deps.assets;
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.financial = deps.financial;
    this.emergency = deps.emergency;
    this.outbox = deps.outbox;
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
    if (["published", "publishing", "measuring_performance"].includes(params.nextStatus)) {
      throw new PolicyBlockedError("External campaign status requires verified provider evidence", "APPROVAL_REQUIRED", 403);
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

    // Idempotent duplicate check BEFORE reserving additional budget
    const dup = await this.db.query<{
      id: string;
      campaign_id: string;
      scene_id: string | null;
      provider: CinemaProvider;
      model: string;
      generation_type: MediaGenerationType;
      idempotency_key: string;
      estimated_cost_cents: number | string;
      actual_cost_cents: number | string | null;
      reservation_id: string | null;
      provider_job_ref: string | null;
      status: MediaJobRecord["status"];
      result_asset_id: string | null;
    }>(
      `SELECT id, campaign_id, scene_id, provider, model, generation_type, idempotency_key,
              estimated_cost_cents, actual_cost_cents, reservation_id, provider_job_ref, status, result_asset_id
       FROM media_generation_jobs WHERE workspace_id = $1 AND idempotency_key = $2`,
      [params.workspaceId, params.idempotencyKey],
    );
    if (dup.rows[0]) {
      const r = dup.rows[0];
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

    // Section 20 & 24: Never animate uninspected or rejected keyframes
    if (params.generationType === "image_to_video") {
      if (!params.keyframeAssetId) {
        throw new ValidationError("image_to_video requires an approved keyframeAssetId");
      }
      const insp = await this.db.query<{ id: string }>(
        `SELECT id FROM quality_inspections
         WHERE workspace_id = $1 AND target_type = 'creative_asset' AND target_id = $2 AND passed = $3
         LIMIT 1`,
        [params.workspaceId, params.keyframeAssetId, true],
      );
      if (insp.rows.length === 0) {
        throw new ConflictError(
          "Keyframe image has not passed SENTINEL quality inspection; animation blocked.",
        );
      }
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
          payload: { jobId: id, provider: params.provider, generationType: params.generationType },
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

  private async assertPublicationApproval(workspaceId: string, targetId: string): Promise<void> {
    const approval = await this.db.query<{ id: string }>(
      `SELECT id FROM approval_requests WHERE workspace_id = $1
       AND action_type = 'cinema.publish' AND target_id = $2
       AND status = 'approved' AND decided_by IS NOT NULL`, [workspaceId, targetId],
    );
    if (!approval.rows[0]) throw new PolicyBlockedError(
      `Owner approval of the exact publication payload is required (cinema.publish target: ${targetId}).`,
      "APPROVAL_REQUIRED", 403,
    );
  }

  /** Convert persisted schedule fields using the same canonical encoding as the request. */
  private scheduleApprovalTarget(row: {
    campaign_id: string; approved_asset_id: string; approved_asset_version: number | string;
    channel: PublicationChannel; ghl_account_ref: string; caption: string; scheduled_for: string; timezone: string;
  }): string {
    return publicationApprovalTarget({
      campaignId: row.campaign_id, approvedAssetId: row.approved_asset_id,
      approvedAssetVersion: Number(row.approved_asset_version), channel: row.channel,
      ghlAccountRef: row.ghl_account_ref, caption: row.caption,
      scheduledForIso: row.scheduled_for, timezone: row.timezone,
    });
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

    const targetId = publicationApprovalTarget(params);
    const idempotencyKey = params.idempotencyKey.trim();
    if (!idempotencyKey) throw new ValidationError("Publication idempotency key is required");
    const dup = await this.db.query<{
      id: string;
      campaign_id: string;
      channel: PublicationChannel;
      ghl_account_ref: string;
      approved_asset_id: string;
      approved_asset_version: number | string;
      caption: string;
      scheduled_for: string;
      timezone: string;
      status: PublicationScheduleRecord["status"];
      external_post_id: string | null;
    }>(
      `SELECT id, campaign_id, channel, ghl_account_ref, approved_asset_id, approved_asset_version,
              caption, scheduled_for, timezone, status, external_post_id
       FROM publication_schedules WHERE workspace_id = $1 AND idempotency_key = $2`,
      [params.workspaceId, idempotencyKey],
    );
    if (dup.rows[0]) {
      const r = dup.rows[0];
      if (this.scheduleApprovalTarget(r) !== targetId) throw new ConflictError("Publication idempotency key already used for a different payload");
      await this.assertPublicationApproval(params.workspaceId, targetId);
      return {
        id: r.id,
        workspaceId: params.workspaceId,
        campaignId: r.campaign_id,
        channel: r.channel,
        ghlAccountRef: r.ghl_account_ref,
        approvedAssetId: r.approved_asset_id,
        approvedAssetVersion: Number(r.approved_asset_version),
        caption: r.caption,
        scheduledFor: r.scheduled_for,
        timezone: r.timezone,
        status: r.status,
        externalPostId: r.external_post_id,
        deduplicated: true,
      };
    }

    const assetCheck = await this.db.query<{ version: number | string }>(
      "SELECT version FROM private_assets WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [params.approvedAssetId, params.workspaceId],
    );
    const assetRow = assetCheck.rows[0];
    if (!assetRow || Number(assetRow.version) !== params.approvedAssetVersion) {
      throw new ConflictError(
        "Approved asset version mismatch; an approval for one version cannot authorize modified content.",
      );
    }

    const campaign = await this.db.query<{ id: string }>(
      "SELECT id FROM creative_campaigns WHERE id = $1 AND workspace_id = $2",
      [params.campaignId, params.workspaceId],
    );
    if (!campaign.rows[0]) throw new NotFoundError("Campaign not found in workspace");
    await this.assertPublicationApproval(params.workspaceId, targetId);

    const id = randomUUID();
    const timezone = params.timezone ?? "America/New_York";
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO publication_schedules
          (id, workspace_id, campaign_id, channel, ghl_account_ref, approved_asset_id,
           approved_asset_version, caption, scheduled_for, timezone, idempotency_key,
           status, external_post_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'scheduled', NULL, $12, $13)`,
        [
          id,
          params.workspaceId,
          params.campaignId,
          params.channel,
          params.ghlAccountRef.trim(),
          params.approvedAssetId,
          params.approvedAssetVersion,
          params.caption.trim(),
          params.scheduledForIso,
          timezone,
          params.idempotencyKey.trim(),
          nowIso,
          nowIso,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `cinema.publication.scheduled:${id}`,
          workspaceId: params.workspaceId,
          eventType: "cinema.publication.scheduled",
          payload: { scheduleId: id, channel: params.channel, ghlAccountRef: params.ghlAccountRef },
          now,
        },
        tx,
      );
    });

    return {
      id,
      workspaceId: params.workspaceId,
      campaignId: params.campaignId,
      channel: params.channel,
      ghlAccountRef: params.ghlAccountRef.trim(),
      approvedAssetId: params.approvedAssetId,
      approvedAssetVersion: params.approvedAssetVersion,
      caption: params.caption.trim(),
      scheduledFor: params.scheduledForIso,
      timezone,
      status: "scheduled",
      externalPostId: null,
      deduplicated: false,
    };
  }

  private async getSchedule(workspaceId: string, scheduleId: string) {
    const res = await this.db.query<{
      campaign_id: string; timezone: string; channel: PublicationChannel; ghl_account_ref: string; caption: string; scheduled_for: string;
      approved_asset_id: string; approved_asset_version: number | string; status: PublicationScheduleRecord["status"];
      external_post_id: string | null;
    }>("SELECT campaign_id, timezone, channel, ghl_account_ref, caption, scheduled_for, approved_asset_id, approved_asset_version, status, external_post_id FROM publication_schedules WHERE id = $1 AND workspace_id = $2", [scheduleId, workspaceId]);
    if (!res.rows[0]) throw new NotFoundError("Scheduled publication not found");
    return res.rows[0];
  }

  private verifyPostBinding(post: Record<string, unknown>, schedule: Awaited<ReturnType<CinemaService["getSchedule"]>>) {
    const accounts = Array.isArray(post.accountIds) ? post.accountIds : [post.accountId];
    if (accounts.length !== 1 || accounts[0] !== schedule.ghl_account_ref || post.summary !== schedule.caption) {
      throw new ConflictError("GHL account or caption does not match the approved schedule");
    }
  }

  /** Explicit owner dispatch only. A lost response leaves a reconciliation lock, never automatic resubmission. */
  public async submitPublication(params: { workspaceId: string; actorUserId: string; scheduleId: string; approvedSha256: string }) {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "owner");
    const schedule = await this.getSchedule(params.workspaceId, params.scheduleId);
    await this.assertPublicationApproval(params.workspaceId, this.scheduleApprovalTarget(schedule));
    this.ghl.assertWorkspaceBinding(params.workspaceId);
    await this.emergency.assertNotHalted([{ scopeType: "global_external_comms", scopeId: "global" }, { scopeType: "provider", scopeId: "ghl" }, { scopeType: "workspace", scopeId: params.workspaceId }]);
    if (schedule.external_post_id || schedule.status !== "scheduled") throw new ConflictError("Publication already dispatched or requires manual reconciliation");
    const { asset, content } = await this.assets.getAssetContent({ workspaceId: params.workspaceId, actorUserId: params.actorUserId, assetId: schedule.approved_asset_id });
    if (asset.version !== Number(schedule.approved_asset_version) || asset.sha256Checksum !== params.approvedSha256) {
      throw new ConflictError("Explicit owner-approved asset digest/version does not match the stored media");
    }
    const platform = ({ instagram_reels: "instagram", facebook: "facebook", linkedin: "linkedin", tiktok: "tiktok" } as Partial<Record<PublicationChannel, string>>)[schedule.channel];
    if (!platform || (["instagram", "tiktok"].includes(platform) && asset.mimeType !== "video/mp4")) {
      throw new PolicyBlockedError("Channel requires additional commissioned media format support", "APPROVAL_REQUIRED", 403);
    }
    const scheduleDate = new Date(schedule.scheduled_for);
    if (!Number.isFinite(scheduleDate.getTime()) || scheduleDate.getTime() <= Date.now()) throw new ValidationError("Schedule must be in the future");
    const claimed = await this.db.query("UPDATE publication_schedules SET status = 'publishing', updated_at = $1 WHERE id = $2 AND workspace_id = $3 AND status = 'scheduled' AND external_post_id IS NULL", [new Date().toISOString(), params.scheduleId, params.workspaceId]);
    if (claimed.rowCount !== 1) throw new ConflictError("Schedule already claimed");
    const media = await this.ghl.uploadApprovedMedia(params.workspaceId, { content, mimeType: asset.mimeType, filename: asset.filename });
    await this.emergency.assertNotHalted([{ scopeType: "global_external_comms", scopeId: "global" }, { scopeType: "provider", scopeId: "ghl" }, { scopeType: "workspace", scopeId: params.workspaceId }]);
    const { postId } = await this.ghl.submitApprovedSocialPost(params.workspaceId, {
      accountId: schedule.ghl_account_ref, platform, summary: schedule.caption, mediaUrl: media.url, mimeType: asset.mimeType,
      scheduleDateIso: scheduleDate.toISOString(), type: platform === "instagram" ? "reel" : "post",
    });
    await this.db.query("UPDATE publication_schedules SET external_post_id = $1, updated_at = $2 WHERE id = $3 AND workspace_id = $4 AND status = 'publishing'", [postId, new Date().toISOString(), params.scheduleId, params.workspaceId]);
    const evidence = await this.ghl.getSocialPost(params.workspaceId, postId);
    this.verifyPostBinding(evidence, schedule);
    if (evidence.status !== "scheduled" || typeof evidence.displayDate !== "string" || Date.parse(evidence.displayDate) !== scheduleDate.getTime() || !Array.isArray(evidence.media) || !evidence.media.some(row => row.url === media.url && row.type === asset.mimeType)) {
      throw new ConflictError("GHL returned a post, but scheduling/media evidence does not match; reconcile before retry");
    }
    await this.db.query("UPDATE publication_schedules SET status = 'scheduled', updated_at = $1 WHERE id = $2 AND workspace_id = $3 AND external_post_id = $4 AND status = 'publishing'", [new Date().toISOString(), params.scheduleId, params.workspaceId, postId]);
    return { status: "scheduled", externalPostId: postId, scheduleId: params.scheduleId };
  }

  public async confirmPublished(params: {
    workspaceId: string;
    scheduleId: string;
    externalPostId: string;
    now?: Date;
  }): Promise<void> {
    const schedule = await this.getSchedule(params.workspaceId, params.scheduleId);
    if (!schedule.external_post_id || schedule.external_post_id !== params.externalPostId || !["scheduled", "published"].includes(schedule.status)) {
      throw new ConflictError("No matching server-dispatched GHL post exists for this schedule");
    }
    const evidence = await this.ghl.getSocialPost(params.workspaceId, schedule.external_post_id);
    this.verifyPostBinding(evidence, schedule);
    if (evidence.status !== "published" || evidence.error) throw new ConflictError("GHL has not independently confirmed publication");
    if (schedule.status === "published") return;
    const res = await this.db.query(
      `UPDATE publication_schedules SET status = 'published', updated_at = $1
       WHERE id = $2 AND workspace_id = $3 AND external_post_id = $4 AND status = 'scheduled'`,
      [(params.now ?? new Date()).toISOString(), params.scheduleId, params.workspaceId, schedule.external_post_id],
    );
    if (res.rowCount !== 1) throw new ConflictError("Publication schedule changed during verification");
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
