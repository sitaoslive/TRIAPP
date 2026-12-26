import { createHash } from "node:crypto";
import { AppError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { resilientFetch, type CostAttributionHook } from "../integrations/http-client.js";

export interface CinemaProviderTransport {
  timeoutMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onCostAttribution?: CostAttributionHook;
}

function transportOpts(t: CinemaProviderTransport, provider: string, operation: string, estimatedCostCents: number) {
  return {
    provider, operation, estimatedCostCents,
    ...(t.timeoutMs !== undefined ? { timeoutMs: t.timeoutMs } : {}),
    ...(t.maxAttempts !== undefined ? { maxAttempts: t.maxAttempts } : {}),
    ...(t.backoffBaseMs !== undefined ? { backoffBaseMs: t.backoffBaseMs } : {}),
    ...(t.fetchImpl ? { fetchImpl: t.fetchImpl } : {}),
    ...(t.sleepImpl ? { sleepImpl: t.sleepImpl } : {}),
    ...(t.onCostAttribution ? { onCostAttribution: t.onCostAttribution } : {}),
  };
}

export interface StructuredImagePromptSpec {
  objective: string;
  subject: string;
  composition: string;
  camera: string;
  lighting: string;
  environment: string;
  materials: string;
  brandConstraints: string[];
  preservationRules: string[];
  avoidElements: string[];
}

export interface StructuredMotionPromptSpec {
  subjectMovement: string;
  cameraMovement: string;
  motionSpeed: "slow" | "moderate" | "dynamic";
  lightingProgression: string;
  productPreservation: string;
  audioDirection: string;
}

export interface ImageGenerationRequest {
  model: string;
  prompt: string;
  size: "1024x1024" | "1024x1536" | "1536x1024";
  background?: "opaque" | "transparent";
  idempotencyKey: string;
}

export interface ImageGenerationResult {
  provider: "openai_images" | "comfyui_local";
  model: string;
  providerJobRef: string;
  mimeType: "image/png";
  bytes: Buffer;
  actualCostCents: number | null;
}

export interface VideoGenerationRequest {
  model: string;
  mode: "text_to_video" | "image_to_video";
  motionPrompt: string;
  durationSeconds: number;
  aspectRatio: "9:16" | "16:9" | "1:1";
  keyframeChecksum?: string;
  /** Actual immutable conditioning bytes, never a checksum alone. */
  keyframe?: { bytes: Buffer; mimeType: "image/png" | "image/jpeg" | "image/webp" };
  idempotencyKey: string;
}

export interface VideoSubmissionResult {
  provider: "ltx_direct" | "comfyui_local";
  model: string;
  providerJobRef: string;
  status: "queued" | "running" | "succeeded";
}

export interface ImageProviderClient {
  generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

export interface VideoProviderClient {
  submitVideoJob(req: VideoGenerationRequest): Promise<VideoSubmissionResult>;
  /**
   * P0-07: poll a submitted job to completion. A `succeeded` result MUST
   * carry the actual output bytes so the caller can checksum real bytes;
   * a provider that can only report a URL/status must not claim success.
   */
  pollVideoJob?(providerJobRef: string): Promise<VideoCompletionResult>;
}

export interface VideoCompletionResult {
  provider: string;
  providerJobRef: string;
  status: "queued" | "running" | "succeeded" | "failed";
  /** Actual output bytes; required when status is "succeeded". */
  bytes?: Buffer;
  contentType?: string;
  actualCostCents: number | null;
  failureReason?: string;
}

/**
 * Prompt 04 Section 19: Deterministic Structured Image Prompt Builder.
 */
export function buildStructuredImagePrompt(spec: StructuredImagePromptSpec): string {
  const parts = [
    `Objective: ${spec.objective.trim()}`,
    `Subject: ${spec.subject.trim()}`,
    `Composition: ${spec.composition.trim()}`,
    `Camera: ${spec.camera.trim()}`,
    `Lighting: ${spec.lighting.trim()}`,
    `Environment: ${spec.environment.trim()}`,
    `Materials: ${spec.materials.trim()}`,
  ];
  if (spec.brandConstraints.length > 0) {
    parts.push(`Brand Constraints: ${spec.brandConstraints.join("; ")}`);
  }
  if (spec.preservationRules.length > 0) {
    parts.push(`Must Preserve Unchanged: ${spec.preservationRules.join("; ")}`);
  }
  if (spec.avoidElements.length > 0) {
    parts.push(`Avoid: ${spec.avoidElements.join("; ")}`);
  }
  return parts.join("\n");
}

/**
 * Prompt 04 Section 23: Dedicated LTX Motion Prompt Builder (separate from image prompts).
 */
export function buildLtxMotionPrompt(spec: StructuredMotionPromptSpec): string {
  return [
    `Subject Movement: ${spec.subjectMovement.trim()}`,
    `Camera Movement: ${spec.cameraMovement.trim()}`,
    `Motion Speed: ${spec.motionSpeed}`,
    `Lighting Progression: ${spec.lightingProgression.trim()}`,
    `Product Preservation: ${spec.productPreservation.trim()}`,
    `Audio Direction: ${spec.audioDirection.trim()}`,
  ].join("\n");
}

/**
 * Prompt 04 Section 5: Canonical OpenAI Images Adapter (official API, fails closed without key).
 */
export class OpenAiImageAdapter implements ImageProviderClient {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly transport: CinemaProviderTransport;

  public constructor(opts: { apiKey?: string | undefined; baseUrl?: string } & CinemaProviderTransport = {}) {
    this.apiKey = opts.apiKey?.trim() || undefined;
    this.baseUrl = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
    this.transport = opts;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  public async generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult> {
    if (!this.apiKey) {
      throw new PolicyBlockedError(
        "OPENAI_API_KEY is not configured; OpenAI image generation fails closed.",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    if (!["gpt-image-1", "gpt-image-1-mini"].includes(req.model)) throw new ValidationError("model is not supported by this OpenAI adapter");
    if (!req.prompt.trim()) {
      throw new ValidationError("Image generation prompt is required");
    }

    const res = await resilientFetch(`${this.baseUrl}/images/generations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
        "idempotency-key": req.idempotencyKey,
      },
      body: JSON.stringify({
        model: req.model,
        prompt: req.prompt,
        size: req.size,
        ...(req.background ? { background: req.background } : {}),
      }),
    }, transportOpts(this.transport, "openai_images", "images.generations", req.model === "gpt-image-1-mini" ? 2 : 8));

    if (!res.ok) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: `OpenAI Images API returned HTTP ${res.status}`,
      });
    }

    const json = (await res.json()) as { data?: Array<{ b64_json?: string }> };
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: "OpenAI Images API response missing b64_json payload",
      });
    }

    return {
      provider: "openai_images",
      model: req.model,
      providerJobRef: `openai:${req.idempotencyKey}`,
      mimeType: "image/png",
      bytes: Buffer.from(b64, "base64"),
      actualCostCents: null,
    };
  }
}

/**
 * Prompt 04 Section 7: Canonical Direct LTX Video Adapter (strictly direct API — ZERO fal.ai).
 */
export class LtxDirectVideoAdapter implements VideoProviderClient {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly transport: CinemaProviderTransport;
  /** Legacy operator-verified polling URL; V2 job refs encode their documented endpoint. */
  private readonly pollUrlTemplate: string | undefined;

  public constructor(opts: {
    apiKey?: string | undefined;
    baseUrl?: string;
    pollUrlTemplate?: string;
  } & CinemaProviderTransport = {}) {
    this.transport = opts;
    this.pollUrlTemplate = opts.pollUrlTemplate?.trim() || undefined;
    this.apiKey = opts.apiKey?.trim() || undefined;
    const base = (opts.baseUrl ?? "https://api.ltx.io/v2").replace(/\/$/, "");
    if (base.toLowerCase().includes("fal.ai") || base.toLowerCase().includes("fal.run")) {
      throw new ValidationError("Part 04 Section 2 forbids routing LTX video generation through fal.ai");
    }
    // V1 is retired; do not send a paid request to a deprecated endpoint.
    this.baseUrl = base.replace(/^https:\/\/api\.ltx\.video\/v1$/, "https://api.ltx.io/v2").replace(/\/v1$/, "/v2");
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  public async submitVideoJob(req: VideoGenerationRequest): Promise<VideoSubmissionResult> {
    if (!this.apiKey) {
      throw new PolicyBlockedError(
        "LTX_API_KEY is not configured; direct LTX video generation fails closed.",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    if (req.durationSeconds < 1 || req.durationSeconds > 20) {
      throw new ValidationError("LTX clip durationSeconds must be between 1 and 20");
    }

    if (!Number.isInteger(req.durationSeconds)) throw new ValidationError("LTX duration must be a whole number of seconds");
    let imageUri: string | undefined;
    if (req.mode === "image_to_video") {
      if (!req.keyframe?.bytes.length || !req.keyframeChecksum) {
        throw new ValidationError("image_to_video requires actual approved keyframe bytes and SHA-256");
      }
      if (req.keyframe.bytes.length > 10 * 1024 * 1024) throw new ValidationError("keyframe exceeds 10 MiB inline limit");
      const actual = createHash("sha256").update(req.keyframe.bytes).digest("hex");
      if (actual !== req.keyframeChecksum.toLowerCase()) throw new ValidationError("keyframe checksum mismatch");
      imageUri = `data:${req.keyframe.mimeType};base64,${req.keyframe.bytes.toString("base64")}`;
    }
    const endpoint = req.mode === "image_to_video" ? "image-to-video" : "text-to-video";
    const model = req.model === "ltx-video-pro" ? "ltx-2-5-pro" : req.model === "ltx-video-fast" ? "ltx-2-5-fast" : req.model;
    if (!["ltx-2-5-pro", "ltx-2-5-fast"].includes(model)) throw new ValidationError("unsupported LTX V2 model");
    const durations = model === "ltx-2-5-pro" ? [6, 8, 10] : [6, 8, 10, 12, 14, 16, 18, 20];
    if (!durations.includes(req.durationSeconds)) throw new ValidationError("unsupported duration for LTX V2 model at 1080p/24fps");
    const resolution = req.aspectRatio === "9:16" ? "1080x1920" : req.aspectRatio === "1:1" ? "1080x1080" : "1920x1080";
    const res = await resilientFetch(`${this.baseUrl}/${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
        "idempotency-key": req.idempotencyKey,
      },
      body: JSON.stringify({
        model,
        prompt: req.motionPrompt,
        duration: req.durationSeconds,
        resolution,
        fps: 24,
        ...(imageUri ? { image_uri: imageUri } : {}),
      }),
    }, { ...transportOpts(this.transport, "ltx_direct", `video.${endpoint}`, 0), estimatedCostCents: null });

    if (!res.ok) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: `Direct LTX API returned HTTP ${res.status}`,
      });
    }

    const json = (await res.json()) as { id?: string; status?: string };
    if (!json.id) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: "Direct LTX API response missing provider job id",
      });
    }

    return {
      provider: "ltx_direct",
      model,
      providerJobRef: `${endpoint}:${json.id}`,
      status: "queued",
    };
  }

  /**
   * Poll for completion and download the actual output bytes into private
   * custody. A legacy ID needs a commissioned pollUrlTemplate; a succeeded job without downloadable bytes is an
   * error, never a metadata-only success.
   */
  public async pollVideoJob(providerJobRef: string): Promise<VideoCompletionResult> {
    if (!this.apiKey) {
      throw new PolicyBlockedError(
        "LTX_API_KEY is not configured; direct LTX video polling fails closed.",
        "TRANSPORT_UNCONFIGURED",
        503,
      );
    }
    const match = /^(image-to-video|text-to-video):([^:]+)$/.exec(providerJobRef);
    if (!match && !this.pollUrlTemplate) {
      throw new PolicyBlockedError("Legacy LTX job needs its commissioned poll URL; refusing to guess endpoint.", "TRANSPORT_UNCONFIGURED", 503);
    }
    if (!providerJobRef.trim()) throw new ValidationError("providerJobRef is required to poll a video job");
    const statusUrl = match
      ? `${this.baseUrl}/${match[1]}/${encodeURIComponent(match[2]!)}`
      : this.pollUrlTemplate!.replace("{id}", encodeURIComponent(providerJobRef));
    if (new URL(statusUrl).origin !== new URL(this.baseUrl).origin) {
      throw new ValidationError("LTX poll origin must match commissioned provider");
    }
    const res = await resilientFetch(statusUrl, {
      method: "GET",
      headers: { authorization: `Bearer ${this.apiKey}` },
    }, transportOpts(this.transport, "ltx_direct", "video.poll", 0));
    if (!res.ok) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: `Direct LTX poll returned HTTP ${res.status}`,
      });
    }
    const json = (await res.json()) as {
      status?: string;
      video_url?: string;
      result_url?: string;
      output_url?: string;
      error?: string;
      result?: { video_url?: string };
    };
    const status = (json.status ?? "").toLowerCase();
    if (status === "failed" || status === "error") {
      return {
        provider: "ltx_direct", providerJobRef, status: "failed",
        actualCostCents: null, failureReason: json.error ?? "provider reported failure",
      };
    }
    if (status !== "succeeded" && status !== "completed" && status !== "complete") {
      return {
        provider: "ltx_direct", providerJobRef,
        status: status === "running" || status === "processing" ? "running" : "queued",
        actualCostCents: null,
      };
    }
    const downloadUrl = json.result?.video_url ?? json.video_url ?? json.result_url ?? json.output_url;
    if (!downloadUrl) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: "Direct LTX job succeeded but returned no downloadable output URL; refusing metadata-only completion",
      });
    }
    const download = await resilientFetch(downloadUrl, { method: "GET" },
      transportOpts(this.transport, "ltx_direct", "video.download", 0));
    if (!download.ok) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: `Direct LTX output download returned HTTP ${download.status}`,
      });
    }
    const bytes = Buffer.from(await download.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new AppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 502,
        message: "Direct LTX output download returned zero bytes",
      });
    }
    return {
      provider: "ltx_direct",
      providerJobRef,
      status: "succeeded",
      bytes,
      contentType: download.headers.get("content-type") ?? "video/mp4",
      actualCostCents: null,
    };
  }
}
