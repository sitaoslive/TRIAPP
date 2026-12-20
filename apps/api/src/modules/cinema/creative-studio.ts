import { createHash, randomUUID } from "node:crypto";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { approvalRequired, blockedUnconfigured, deriveIdempotencyKey } from "../integrations/http-client.js";
import type { ImageProviderClient, VideoProviderClient } from "./providers.js";

/**
 * B-012 — Creative studio generation pipeline:
 *   script -> assets (image/video/voice) -> render job -> QA -> approval -> publish
 *
 * Fail-closed rules:
 *  - A stage whose provider is not injected/configured ends `blocked` with an
 *    explicit reason; no asset, render or publication is ever fabricated.
 *  - Publish requires QA pass + explicit owner approval + a configured
 *    publisher. Scheduling/publishing without any of those throws.
 *  - Costs are provider-reported actuals when available; estimates are
 *    labelled `estimate` and never presented as actual spend.
 * State is held in an injected store (in-memory default for sandbox/tests;
 * the integrator can back it with the existing cinema tables).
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
  checksumSha256: string | undefined;
  sizeBytes: number | undefined;
  actualCostCents: number | null;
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
  rightsEvidenceSha256: string | undefined;
  brandConstraints: string[];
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
  }): Promise<{ providerJobRef: string; outputChecksumSha256: string; sizeBytes: number; actualCostCents: number | null }>;
}

export interface CreativePublisher {
  publish(input: {
    project: CreativeProject; channel: string; scheduleAtIso?: string; ownerApproved: true;
  }): Promise<{ publishRef: string; status: string }>;
}

export interface CreativeStudioDeps {
  imageProvider?: ImageProviderClient & { isConfigured?: () => boolean };
  videoProvider?: VideoProviderClient & { isConfigured?: () => boolean };
  voiceProvider?: VoiceProviderClient & { isConfigured?: () => boolean };
  renderProvider?: RenderProviderClient;
  publisher?: CreativePublisher;
  store?: Map<string, CreativeProject>;
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

export class CreativeStudioPipeline {
  private readonly deps: CreativeStudioDeps;
  private readonly store: Map<string, CreativeProject>;
  private readonly byIdempotencyKey = new Map<string, string>();

  public constructor(deps: CreativeStudioDeps = {}) {
    this.deps = deps;
    this.store = deps.store ?? new Map();
  }

  public createProject(input: {
    workspaceId: string;
    title: string;
    script: string;
    brandConstraints?: string[];
    rightsEvidenceSha256?: string;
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
    const existingId = this.byIdempotencyKey.get(key);
    if (existingId) {
      const existing = this.store.get(existingId);
      if (existing) return existing;
    }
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
      rightsEvidenceSha256: input.rightsEvidenceSha256,
      brandConstraints: input.brandConstraints ?? [],
      // Rough pre-flight estimate only; labelled as such everywhere it surfaces.
      estimatedCostCents: 8 + 2 + 5,
      costBasis: "estimate",
      actualCostCents: 0,
      publishRef: undefined,
      createdAt: now,
      updatedAt: now,
    };
    this.store.set(project.id, project);
    this.byIdempotencyKey.set(key, project.id);
    return project;
  }

  public getProject(projectId: string): CreativeProject {
    const project = this.store.get(projectId);
    if (!project) throw new ValidationError(`creative project not found: ${projectId}`);
    return project;
  }

  private touch(project: CreativeProject, stage: CreativeStage, blockedReason?: string): CreativeProject {
    project.stage = stage;
    project.blockedReason = blockedReason;
    project.updatedAt = new Date().toISOString();
    return project;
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
  }): Promise<CreativeProject> {
    const project = this.getProject(projectId);
    if (project.stage !== "script_ready" && project.stage !== "blocked") {
      throw new ValidationError(`cannot generate assets from stage ${project.stage}`);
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
        model: "gpt-image-1",
        prompt: input.imagePrompt,
        size: input.aspectRatio === "9:16" ? "1024x1536" : input.aspectRatio === "1:1" ? "1024x1024" : "1536x1024",
        idempotencyKey: deriveIdempotencyKey(["creative.image", project.id]),
      });
      project.assets.push({
        kind: "image", provider: image.provider, providerJobRef: image.providerJobRef,
        checksumSha256: createHash("sha256").update(image.bytes).digest("hex"),
        sizeBytes: image.bytes.byteLength, actualCostCents: image.actualCostCents,
      });
      project.actualCostCents += image.actualCostCents;

      const video = await (this.deps.videoProvider as VideoProviderClient).submitVideoJob({
        model: "ltx-video-pro",
        mode: "text_to_video",
        motionPrompt: input.motionPrompt,
        durationSeconds: input.durationSeconds ?? 8,
        aspectRatio: input.aspectRatio ?? "9:16",
        idempotencyKey: deriveIdempotencyKey(["creative.video", project.id]),
      });
      project.assets.push({
        kind: "video", provider: video.provider, providerJobRef: video.providerJobRef,
        checksumSha256: undefined, sizeBytes: undefined, actualCostCents: null,
      });

      if (input.voiceText) {
        const voice = await (this.deps.voiceProvider as VoiceProviderClient).synthesizeSpeech({
          text: input.voiceText,
        });
        project.assets.push({
          kind: "voice", provider: "elevenlabs",
          providerJobRef: deriveIdempotencyKey(["creative.voice", project.id]),
          checksumSha256: createHash("sha256").update(Buffer.from(voice.audioBase64, "base64")).digest("hex"),
          sizeBytes: voice.audioByteLength, actualCostCents: null,
        });
      }
    } catch (err) {
      const blocked = err instanceof PolicyBlockedError;
      this.touch(project, blocked ? "blocked" : "failed", err instanceof Error ? err.message : "asset generation failed");
      throw err;
    }
    return this.touch(project, "assets_ready");
  }

  /** assets -> render job. No renderer injected = explicit blocked, never a fake render. */
  public async render(projectId: string): Promise<CreativeProject> {
    const project = this.getProject(projectId);
    if (project.stage !== "assets_ready") {
      throw new ValidationError(`cannot render from stage ${project.stage}; assets must be ready`);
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
      if (!SHA256_RE.test(result.outputChecksumSha256)) {
        throw new ValidationError("render provider returned invalid output checksum");
      }
      project.assets.push({
        kind: "render", provider: "render", providerJobRef: result.providerJobRef,
        checksumSha256: result.outputChecksumSha256, sizeBytes: result.sizeBytes,
        actualCostCents: result.actualCostCents,
      });
      if (result.actualCostCents !== null) project.actualCostCents += result.actualCostCents;
    } catch (err) {
      this.touch(project, err instanceof PolicyBlockedError ? "blocked" : "failed",
        err instanceof Error ? err.message : "render failed");
      throw err;
    }
    return this.touch(project, "render_ready");
  }

  /** Deterministic QA gate. Failing QA blocks approval/publish. */
  public runQa(projectId: string): CreativeProject {
    const project = this.getProject(projectId);
    if (project.stage !== "render_ready" && project.stage !== "qa_failed") {
      throw new ValidationError(`cannot run QA from stage ${project.stage}`);
    }
    const kinds = new Set(project.assets.map((a) => a.kind));
    const checks: CreativeQaCheck[] = [
      { id: "script_present", passed: project.script.length >= 20, detail: `script ${project.script.length} chars` },
      { id: "image_asset", passed: kinds.has("image"), detail: kinds.has("image") ? "image asset present" : "missing image asset" },
      { id: "video_asset", passed: kinds.has("video"), detail: kinds.has("video") ? "video asset present" : "missing video asset" },
      { id: "render_asset", passed: kinds.has("render"), detail: kinds.has("render") ? "render output present" : "missing render output" },
      {
        id: "rights_evidence",
        passed: Boolean(project.rightsEvidenceSha256 && SHA256_RE.test(project.rightsEvidenceSha256)),
        detail: project.rightsEvidenceSha256 ? "rights evidence recorded" : "no rights evidence; publish blocked",
      },
      {
        id: "no_unverified_claims",
        passed: !/\b(guaranteed|100%|risk[- ]free|garantizado)\b/i.test(project.script),
        detail: "script scanned for absolute/guarantee claims",
      },
      {
        id: "brand_constraints_recorded",
        passed: project.brandConstraints.length > 0,
        detail: `${project.brandConstraints.length} brand constraint(s) recorded`,
      },
    ];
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
