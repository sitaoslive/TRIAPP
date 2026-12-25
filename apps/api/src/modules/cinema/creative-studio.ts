import { createHash, randomUUID } from "node:crypto";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { approvalRequired, blockedUnconfigured, deriveIdempotencyKey } from "../integrations/http-client.js";
import {
  TRINITY_BRAND_PROFILE,
  validateBrandUsage,
  type BrandProfile,
  type BrandUsage,
  type BrandViolation,
} from "./brand-tokens.js";
import {
  evaluateCreativeQa,
  type CreativeQaReport,
  type CriticalDefect,
  type QaDimensionId,
} from "./creative-qa.js";
import {
  FileCreativeProjectStore,
  UnconfiguredCreativeProjectStore,
  mapAsTestDoubleStore,
  type CreativeProjectStore,
  type CreativeStoreKind,
} from "./creative-store.js";
import type { ImageProviderClient, VideoProviderClient } from "./providers.js";

export type { BrandProfile, BrandUsage, BrandViolation } from "./brand-tokens.js";
export type { CreativeQaReport } from "./creative-qa.js";
export type { CreativeProjectStore, CreativeStoreKind } from "./creative-store.js";

/**
 * B-012 + P0-07/P1-14 — Creative studio generation pipeline:
 *   script -> assets (image/video/voice) -> render job -> QA -> approval -> publish
 *
 * Fail-closed rules:
 *  - State lives in a durable `CreativeProjectStore`. There is NO silent
 *    in-memory production default: inject a store, pass `storePath`, or set
 *    CREATIVE_STUDIO_STORE_PATH; otherwise every operation blocks with an
 *    explicit reason. A Map / InMemory store is an explicit test double.
 *  - Every asset checksum is computed from actual bytes. Video submit alone
 *    records no checksum: `completeVideoAsset` polls the provider and only
 *    records completion (checksum + size) from downloaded bytes. Render
 *    likewise requires output bytes; a provider-claimed hash is verified
 *    against the bytes, never trusted.
 *  - QA is the independent §10.2 rubric (92 premium / 97 flagship, critical
 *    defects force fail, evaluator != producer, provenance/rights linked,
 *    brand-token violations flagged and failing). Deterministic checks run
 *    alongside; without a rubric evaluation QA cannot pass.
 *  - Publish requires QA pass + explicit owner approval + a configured
 *    publisher. Costs are provider-reported actuals when available;
 *    estimates are labelled `estimate` and never presented as actual spend.
 */
export type CreativeStage =
  | "script_ready"
  | "assets_generating"
  | "assets_ready"
  | "rendering"
  | "render_ready"
  | "qa_passed"
  | "qa_failed"
  | "approved"
  | "published"
  | "blocked"
  | "failed";

export interface CreativeAsset {
  kind: "image" | "video" | "voice" | "render";
  provider: string;
  providerJobRef: string;
  /** sha256 of actual bytes; undefined until bytes are in custody. */
  checksumSha256: string | undefined;
  sizeBytes: number | undefined;
  actualCostCents: number | null;
  /** submitted = provider job exists, bytes not yet verified. */
  status: "submitted" | "completed" | "failed";
  completedAt: string | undefined;
}

export interface CreativeQaCheck {
  id: string;
  passed: boolean;
  detail: string;
}

export interface CreativeProject {
  id: string;
  workspaceId: string;
  title: string;
  script: string;
  stage: CreativeStage;
  blockedReason: string | undefined;
  assets: CreativeAsset[];
  qaChecks: CreativeQaCheck[];
  /** Independent §10.2 rubric report; undefined until evaluated. */
  qaReport: CreativeQaReport | undefined;
  producerId: string;
  rightsEvidenceSha256: string | undefined;
  /** Provenance references (source assets, licences, brief) linked to rights. */
  provenanceRefs: string[];
  brandConstraints: string[];
  /** Active brand profile: Trinity house tokens or a preserved client brand. */
  brandProfile: BrandProfile;
  brandUsage: BrandUsage | undefined;
  brandViolations: BrandViolation[];
  estimatedCostCents: number;
  costBasis: "estimate";
  actualCostCents: number;
  publishRef: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface VoiceProviderClient {
  synthesizeSpeech(input: { text: string; voiceId?: string }): Promise<{
    audioByteLength: number; contentType: string; audioBase64: string;
  }>;
}

export interface RenderProviderClient {
  render(input: {
    projectId: string; script: string; assets: CreativeAsset[]; idempotencyKey: string;
  }): Promise<{
    providerJobRef: string;
    /** Actual rendered bytes; required — metadata-only renders are rejected. */
    outputBytes?: Buffer;
    /** Optional provider-claimed hash; verified against outputBytes. */
    outputChecksumSha256?: string;
    sizeBytes?: number;
    actualCostCents: number | null;
  }>;
}

export interface CreativePublisher {
  publish(input: {
    project: CreativeProject; channel: string; scheduleAtIso?: string; ownerApproved: true;
  }): Promise<{ publishRef: string; status: string }>;
}

export interface CreativeStudioDeps {
  /** Independent keyframe evaluator must inspect actual bytes before animation.
   * No live provider call is authorized by the generation pipeline alone. */
  approveKeyframe?: (input: { project: CreativeProject; bytes: Buffer; checksum: string }) => Promise<boolean>;
  imageModel?: string;
  videoModel?: string;
  imageProvider?: ImageProviderClient & { isConfigured?: () => boolean };
  videoProvider?: VideoProviderClient & { isConfigured?: () => boolean };
  voiceProvider?: VoiceProviderClient & { isConfigured?: () => boolean };
  renderProvider?: RenderProviderClient;
  publisher?: CreativePublisher;
  /**
   * Durable store (production) or explicit test double. A raw Map is still
   * accepted for legacy tests and is labelled `in_memory_test_double`.
   */
  store?: CreativeProjectStore<CreativeProject> | Map<string, CreativeProject>;
  /** Convenience: durable JSON file store at this path. */
  storePath?: string;
  /** Identity recorded as producer for evaluator-independence checks. */
  producerId?: string;
}

export interface CreativeQaRubricInput {
  evaluatorId: string;
  evaluatorVersion: string;
  confidence: number;
  targetTier?: "premium" | "flagship";
  scores: Partial<Record<QaDimensionId, number>>;
  evidence: Partial<Record<QaDimensionId, string>>;
  criticalDefects?: CriticalDefect[];
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

function sha256Of(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export class CreativeStudioPipeline {
  private readonly deps: CreativeStudioDeps;
  private readonly store: CreativeProjectStore<CreativeProject>;
  private readonly producerId: string;

  public constructor(deps: CreativeStudioDeps = {}) {
    this.deps = deps;
    this.producerId = deps.producerId?.trim() || "creative-studio-pipeline";
    if (deps.store instanceof Map) {
      this.store = mapAsTestDoubleStore(deps.store);
    } else if (deps.store) {
      this.store = deps.store;
    } else if (deps.storePath?.trim()) {
      this.store = new FileCreativeProjectStore<CreativeProject>(deps.storePath.trim());
    } else if (process.env.CREATIVE_STUDIO_STORE_PATH?.trim()) {
      this.store = new FileCreativeProjectStore<CreativeProject>(
        process.env.CREATIVE_STUDIO_STORE_PATH.trim(),
      );
    } else {
      // No silent in-memory production default (P0-07).
      this.store = new UnconfiguredCreativeProjectStore<CreativeProject>();
    }
  }

  /** Which backing store is in use; `unconfigured` blocks every operation. */
  public get storeKind(): CreativeStoreKind {
    return this.store.kind;
  }

  public createProject(input: {
    workspaceId: string;
    title: string;
    script: string;
    brandConstraints?: string[];
    /** Client brand override; defaults to Trinity house tokens. */
    brandProfile?: BrandProfile;
    brandUsage?: BrandUsage;
    rightsEvidenceSha256?: string;
    provenanceRefs?: string[];
    idempotencyKey?: string;
  }): CreativeProject {
    if (!input.workspaceId.trim() || !input.title.trim()) {
      throw new ValidationError("workspaceId and title are required");
    }
    const script = input.script.trim();
    if (script.length < 20) throw new ValidationError("script must be at least 20 characters");
    if (input.rightsEvidenceSha256 && !SHA256_RE.test(input.rightsEvidenceSha256)) {
      throw new ValidationError("rightsEvidenceSha256 must be 64 hex characters");
    }
    const key = input.idempotencyKey ?? deriveIdempotencyKey([
      "creative.project", input.workspaceId, input.title.trim(), createHash("sha256").update(script).digest("hex"),
    ]);
    const existing = this.store.getByIdempotencyKey(key);
    if (existing) return existing;
    const brandProfile = input.brandProfile ?? TRINITY_BRAND_PROFILE;
    const now = new Date().toISOString();
    const project: CreativeProject = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      title: input.title.trim(),
      script,
      stage: "script_ready",
      blockedReason: undefined,
      assets: [],
      qaChecks: [],
      qaReport: undefined,
      producerId: this.producerId,
      rightsEvidenceSha256: input.rightsEvidenceSha256,
      provenanceRefs: input.provenanceRefs ?? [],
      brandConstraints: input.brandConstraints ?? [],
      brandProfile,
      brandUsage: input.brandUsage,
      brandViolations: input.brandUsage ? validateBrandUsage(brandProfile, input.brandUsage) : [],
      // Rough pre-flight estimate only; labelled as such everywhere it surfaces.
      estimatedCostCents: 8 + 2 + 5,
      costBasis: "estimate",
      actualCostCents: 0,
      publishRef: undefined,
      createdAt: now,
      updatedAt: now,
    };
    this.store.save(project, key);
    return structuredClone(project);
  }

  public getProject(projectId: string): CreativeProject {
    const project = this.store.get(projectId);
    if (!project) throw new ValidationError(`creative project not found: ${projectId}`);
    return project;
  }

  public listProjects(workspaceId?: string): CreativeProject[] {
    return this.store.list().filter((p) => workspaceId === undefined || p.workspaceId === workspaceId);
  }

  private touch(project: CreativeProject, stage: CreativeStage, blockedReason?: string): CreativeProject {
    project.stage = stage;
    project.blockedReason = blockedReason;
    project.updatedAt = new Date().toISOString();
    this.store.save(project);
    return structuredClone(project);
  }

  private providerBlocked(name: string, env: string): PolicyBlockedError {
    return blockedUnconfigured(`Creative ${name} provider`, [env]);
  }

  /** script -> assets. Any missing provider blocks the whole stage explicitly. */
  public async generateAssets(projectId: string, input: {
    imagePrompt: string;
    motionPrompt: string;
    voiceText?: string;
    aspectRatio?: "9:16" | "16:9" | "1:1";
    durationSeconds?: number;
    brandUsage?: BrandUsage;
  }): Promise<CreativeProject> {
    const project = this.getProject(projectId);
    if (project.stage !== "script_ready" && project.stage !== "blocked") {
      throw new ValidationError(`cannot generate assets from stage ${project.stage}`);
    }
    if (project.assets.length > 0) throw new ValidationError("existing assets require reconciliation before another generation attempt");
    if (input.brandUsage) {
      project.brandUsage = input.brandUsage;
      project.brandViolations = validateBrandUsage(project.brandProfile, input.brandUsage);
    }
    const missing: string[] = [];
    if (!this.deps.imageProvider || this.deps.imageProvider.isConfigured?.() === false) missing.push("OPENAI_API_KEY");
    if (!this.deps.videoProvider || this.deps.videoProvider.isConfigured?.() === false) missing.push("LTX_API_KEY");
    if (input.voiceText && (!this.deps.voiceProvider || this.deps.voiceProvider.isConfigured?.() === false)) {
      missing.push("ELEVENLABS_API_KEY");
    }
    if (missing.length > 0) {
      this.touch(project, "blocked", `missing provider credentials: ${missing.join(", ")}`);
      throw blockedUnconfigured("Creative asset generation", missing);
    }
    this.touch(project, "assets_generating");
    try {
      const image = await (this.deps.imageProvider as ImageProviderClient).generateImage({
        model: this.deps.imageModel ?? "gpt-image-1",
        prompt: input.imagePrompt,
        size: (input.aspectRatio ?? "9:16") === "9:16" ? "1024x1536" : input.aspectRatio === "1:1" ? "1024x1024" : "1536x1024",
        idempotencyKey: deriveIdempotencyKey(["creative.image", project.id]),
      });
      if (!image.bytes || image.bytes.byteLength === 0) {
        throw new ValidationError("image provider returned no bytes; refusing metadata-only asset");
      }
      project.assets.push({
        kind: "image", provider: image.provider, providerJobRef: image.providerJobRef,
        checksumSha256: sha256Of(image.bytes),
        sizeBytes: image.bytes.byteLength, actualCostCents: image.actualCostCents,
        status: "completed", completedAt: new Date().toISOString(),
      });
      if (image.actualCostCents !== null) project.actualCostCents += image.actualCostCents;

      const checksum = sha256Of(image.bytes);
      // Persist the generated still metadata even when the review denies animation.
      this.store.save(project);
      if (!this.deps.approveKeyframe || !await this.deps.approveKeyframe({ project: structuredClone(project), bytes: image.bytes, checksum })) {
        throw approvalRequired("Independent keyframe inspection and animation authorization");
      }
      const video = await (this.deps.videoProvider as VideoProviderClient).submitVideoJob({
        model: this.deps.videoModel ?? "ltx-video-pro",
        mode: "image_to_video",
        keyframeChecksum: checksum,
        keyframe: { bytes: image.bytes, mimeType: image.mimeType },
        motionPrompt: input.motionPrompt,
        durationSeconds: input.durationSeconds ?? 8,
        aspectRatio: input.aspectRatio ?? "9:16",
        idempotencyKey: deriveIdempotencyKey(["creative.video", project.id]),
      });
      // Submit is NOT completion: no checksum/size until bytes are polled
      // into custody via completeVideoAsset (P0-07).
      project.assets.push({
        kind: "video", provider: video.provider, providerJobRef: video.providerJobRef,
        checksumSha256: undefined, sizeBytes: undefined, actualCostCents: null,
        status: "submitted", completedAt: undefined,
      });

      if (input.voiceText) {
        const voice = await (this.deps.voiceProvider as VoiceProviderClient).synthesizeSpeech({
          text: input.voiceText,
        });
        const voiceBytes = Buffer.from(voice.audioBase64, "base64");
        if (voiceBytes.byteLength === 0) {
          throw new ValidationError("voice provider returned no audio bytes");
        }
        project.assets.push({
          kind: "voice", provider: "elevenlabs",
          providerJobRef: deriveIdempotencyKey(["creative.voice", project.id]),
          checksumSha256: sha256Of(voiceBytes),
          sizeBytes: voiceBytes.byteLength, actualCostCents: null,
          status: "completed", completedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      const blocked = err instanceof PolicyBlockedError;
      this.touch(project, blocked ? "blocked" : "failed", err instanceof Error ? err.message : "asset generation failed");
      throw err;
    }
    return this.touch(project, "assets_ready");
  }

  /**
   * Poll the video provider until the submitted job completes, then record
   * the output checksum computed from the actual downloaded bytes.
   * Still-running jobs leave the asset `submitted` (no fake completion);
   * failed jobs mark it `failed`; success without bytes is rejected.
   */
  public async completeVideoAsset(projectId: string): Promise<CreativeProject> {
    const project = this.getProject(projectId);
    const video = project.assets.find((a) => a.kind === "video" && a.status === "submitted");
    if (!video) {
      const done = project.assets.find((a) => a.kind === "video" && a.status === "completed");
      if (done) return structuredClone(project); // already byte-verified
      throw new ValidationError("no submitted video asset awaiting completion");
    }
    const provider = this.deps.videoProvider;
    if (!provider?.pollVideoJob) {
      this.touch(project, "blocked", "video provider has no commissioned completion polling");
      throw blockedUnconfigured("Creative video completion polling", ["LTX_POLL_URL_TEMPLATE"]);
    }
    const result = await provider.pollVideoJob(video.providerJobRef);
    if (result.status === "queued" || result.status === "running") {
      project.blockedReason = `video job ${video.providerJobRef} still ${result.status}`;
      project.updatedAt = new Date().toISOString();
      this.store.save(project);
      return structuredClone(project);
    }
    if (result.status === "failed") {
      video.status = "failed";
      return this.touch(project, "failed", `video job failed: ${result.failureReason ?? "provider reported failure"}`);
    }
    if (!result.bytes || result.bytes.byteLength === 0) {
      throw new ValidationError(
        "video provider reported success without output bytes; refusing metadata-only completion",
      );
    }
    video.checksumSha256 = sha256Of(result.bytes);
    video.sizeBytes = result.bytes.byteLength;
    video.actualCostCents = result.actualCostCents;
    video.status = "completed";
    video.completedAt = new Date().toISOString();
    if (result.actualCostCents !== null) project.actualCostCents += result.actualCostCents;
    return this.touch(project, project.stage === "blocked" ? "assets_ready" : project.stage);
  }

  /** assets -> render job. No renderer injected = explicit blocked, never a fake render. */
  public async render(projectId: string): Promise<CreativeProject> {
    const project = this.getProject(projectId);
    if (project.stage !== "assets_ready") {
      throw new ValidationError(`cannot render from stage ${project.stage}; assets must be ready`);
    }
    const incomplete = project.assets.filter((a) => a.status !== "completed" || !a.checksumSha256);
    if (incomplete.length > 0) {
      throw new ValidationError(
        `cannot render: ${incomplete.map((a) => a.kind).join(", ")} asset(s) not byte-verified complete ` +
          "(complete the video job first)",
      );
    }
    if (!this.deps.renderProvider) {
      this.touch(project, "blocked", "no render provider commissioned");
      throw this.providerBlocked("render", "RENDER_PROVIDER");
    }
    this.touch(project, "rendering");
    try {
      const result = await this.deps.renderProvider.render({
        projectId: project.id,
        script: project.script,
        assets: project.assets,
        idempotencyKey: deriveIdempotencyKey(["creative.render", project.id]),
      });
      if (!result.outputBytes || result.outputBytes.byteLength === 0) {
        throw new ValidationError(
          "render provider returned no output bytes; refusing metadata-only render completion",
        );
      }
      const checksum = sha256Of(result.outputBytes);
      if (result.outputChecksumSha256 && result.outputChecksumSha256.toLowerCase() !== checksum) {
        throw new ValidationError(
          "render provider claimed checksum does not match actual output bytes",
        );
      }
      project.assets.push({
        kind: "render", provider: "render", providerJobRef: result.providerJobRef,
        checksumSha256: checksum, sizeBytes: result.outputBytes.byteLength,
        actualCostCents: result.actualCostCents,
        status: "completed", completedAt: new Date().toISOString(),
      });
      if (result.actualCostCents !== null) project.actualCostCents += result.actualCostCents;
    } catch (err) {
      this.touch(project, err instanceof PolicyBlockedError ? "blocked" : "failed",
        err instanceof Error ? err.message : "render failed");
      throw err;
    }
    return this.touch(project, "render_ready");
  }

  /**
   * QA gate: deterministic integrity checks + independent §10.2 rubric.
   * Without a rubric evaluation from an evaluator other than the producer,
   * QA fails explicitly — script/type checks alone are not premium visual
   * certification. Brand-token violations are flagged here (P1-14).
   */
  public runQa(projectId: string, rubric?: CreativeQaRubricInput): CreativeProject {
    const project = this.getProject(projectId);
    if (project.stage !== "render_ready" && project.stage !== "qa_failed") {
      throw new ValidationError(`cannot run QA from stage ${project.stage}`);
    }
    project.brandViolations = validateBrandUsage(project.brandProfile, project.brandUsage);
    const kinds = new Set(project.assets.map((a) => a.kind));
    const unverified = project.assets.filter((a) => a.status !== "completed" || !a.checksumSha256);
    const checks: CreativeQaCheck[] = [
      { id: "script_present", passed: project.script.length >= 20, detail: `script ${project.script.length} chars` },
      { id: "image_asset", passed: kinds.has("image"), detail: kinds.has("image") ? "image asset present" : "missing image asset" },
      { id: "video_asset", passed: kinds.has("video"), detail: kinds.has("video") ? "video asset present" : "missing video asset" },
      { id: "render_asset", passed: kinds.has("render"), detail: kinds.has("render") ? "render output present" : "missing render output" },
      {
        id: "asset_checksums_from_bytes",
        passed: project.assets.length > 0 && unverified.length === 0,
        detail: unverified.length === 0
          ? "every asset checksum computed from actual bytes"
          : `unverified asset(s): ${unverified.map((a) => `${a.kind}:${a.status}`).join(", ")}`,
      },
      {
        id: "rights_evidence",
        passed: Boolean(project.rightsEvidenceSha256 && SHA256_RE.test(project.rightsEvidenceSha256)),
        detail: project.rightsEvidenceSha256 ? "rights evidence recorded" : "no rights evidence; publish blocked",
      },
      {
        id: "provenance_linked",
        passed: project.provenanceRefs.some((ref) => ref.trim().length > 0),
        detail: project.provenanceRefs.length > 0
          ? `${project.provenanceRefs.length} provenance reference(s) linked`
          : "no provenance references linked to rights evidence",
      },
      {
        id: "no_unverified_claims",
        passed: !/\b(guaranteed|100%|risk[- ]free|garantizado)\b/i.test(project.script),
        detail: "script scanned for absolute/guarantee claims",
      },
      {
        id: "brand_tokens",
        passed: project.brandViolations.length === 0,
        detail: project.brandViolations.length === 0
          ? `${project.brandProfile.brandId} design tokens compliant`
          : project.brandViolations.map((v) => `${v.kind}:${v.value || "undeclared"}`).join(", "),
      },
    ];

    if (!rubric) {
      checks.push({
        id: "independent_rubric",
        passed: false,
        detail: "no independent §10.2 rubric evaluation supplied; deterministic checks alone cannot certify premium quality",
      });
      project.qaReport = undefined;
    } else {
      // Throws if evaluator == producer (self-approval is a hard error).
      const report = evaluateCreativeQa({
        producerId: project.producerId,
        evaluatorId: rubric.evaluatorId,
        evaluatorVersion: rubric.evaluatorVersion,
        confidence: rubric.confidence,
        ...(rubric.targetTier ? { targetTier: rubric.targetTier } : {}),
        scores: rubric.scores,
        evidence: rubric.evidence,
        ...(rubric.criticalDefects ? { criticalDefects: rubric.criticalDefects } : {}),
        rightsEvidenceSha256: project.rightsEvidenceSha256,
        provenanceRefs: project.provenanceRefs,
        artifactChecksums: project.assets
          .map((a) => a.checksumSha256)
          .filter((sum): sum is string => Boolean(sum)),
        brandViolations: project.brandViolations,
      });
      project.qaReport = report;
      checks.push({
        id: "independent_rubric",
        passed: report.passed,
        detail: report.passed
          ? `${report.totalScore}/100 >= ${report.threshold} (${report.targetTier}), evaluator ${report.evaluatorId}`
          : `${report.totalScore}/100 (${report.targetTier} threshold ${report.threshold}): ${report.failReasons.join("; ")}`,
      });
    }

    project.qaChecks = checks;
    const passed = checks.every((c) => c.passed);
    return this.touch(project, passed ? "qa_passed" : "qa_failed",
      passed ? undefined : `QA failed: ${checks.filter((c) => !c.passed).map((c) => c.id).join(", ")}`);
  }

  public approve(projectId: string, input: { ownerApproved: boolean }): CreativeProject {
    const project = this.getProject(projectId);
    if (!input.ownerApproved) throw approvalRequired("Creative project approval");
    if (project.stage !== "qa_passed") {
      throw new ValidationError(`cannot approve from stage ${project.stage}; QA must pass first`);
    }
    return this.touch(project, "approved");
  }

  /** Approval-gated publish via injected publisher (GHL Social / YouTube). */
  public async publish(projectId: string, input: {
    channel: string; scheduleAtIso?: string; ownerApproved: boolean;
  }): Promise<CreativeProject> {
    const project = this.getProject(projectId);
    if (!input.ownerApproved) throw approvalRequired("Creative publish");
    if (project.stage !== "approved") {
      throw new ValidationError(`cannot publish from stage ${project.stage}; approval required first`);
    }
    if (!this.deps.publisher) {
      this.touch(project, "blocked", "no publisher commissioned for channel");
      throw blockedUnconfigured("Creative publisher", ["PUBLISHER_ADAPTER"]);
    }
    const result = await this.deps.publisher.publish({
      project, channel: input.channel, ownerApproved: true,
      ...(input.scheduleAtIso ? { scheduleAtIso: input.scheduleAtIso } : {}),
    });
    if (!result.publishRef.trim()) {
      this.touch(project, "failed", "publisher returned no publish reference");
      throw new ValidationError("publisher returned no publish reference (refusing fake publish)");
    }
    project.publishRef = result.publishRef;
    return this.touch(project, "published");
  }
}
