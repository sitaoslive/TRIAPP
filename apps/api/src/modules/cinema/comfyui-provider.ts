import { createHash } from "node:crypto";
import { ValidationError, PolicyBlockedError } from "../../errors/app-error.js";
import { normalizeBaseUrl, resilientFetch } from "../integrations/http-client.js";
import type { ImageGenerationRequest, ImageGenerationResult, ImageProviderClient, VideoGenerationRequest, VideoSubmissionResult, VideoCompletionResult, VideoProviderClient, CinemaProviderTransport } from "./providers.js";

/** Operator-reviewed, pinned ComfyUI API-format graph. No graph or node ID
 * comes from an agent, HTTP caller, or untrusted prompt. A workflow is only
 * commissioned after checking its exact weights, licensing and GPU fit. */
export interface LocalCreativeRecipe {
  model: string;
  graph: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  text: { node: string; input: string };
  reference?: { node: string; input: string };
  outputNode: string;
  aspectRatio: "9:16" | "16:9" | "1:1";
  durationSeconds?: number;
  graphSha256: string;
}
type Output = { filename: string; subfolder: string; type: string };
type History = Record<string, { status?: { status_str?: string; completed?: boolean }; outputs?: Record<string, { images?: Output[]; videos?: Output[]; gifs?: Output[] }> }>;
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const png = (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
const mp4 = (b: Buffer) => b.length > 12 && b.toString("ascii", 4, 8) === "ftyp";

/** Private self-hosted ComfyUI via an authenticated TLS reverse proxy. Native
 * /prompt, /upload/image, /history and /view endpoints; no hosted paid fallback.
 * A mutation is never retried after ambiguous submission. GPU capacity and
 * costs are independently commissioned; no per-request model fee is assumed. */
export class ComfyUiCreativeAdapter implements ImageProviderClient, VideoProviderClient {
  private readonly base: string;
  private readonly recipes: LocalCreativeRecipe[];
  public constructor(private readonly options: CinemaProviderTransport & {
    baseUrl: string; accessToken: string; recipes: LocalCreativeRecipe[];
    pollAttempts?: number; pollIntervalMs?: number;
  }) {
    this.base = normalizeBaseUrl(options.baseUrl, "comfyui_local");
    if (!options.accessToken.trim()) throw new ValidationError("private ComfyUI gateway authentication required");
    this.recipes = structuredClone(options.recipes);
    for (const r of this.recipes) {
      if (sha(JSON.stringify(r.graph)) !== r.graphSha256) throw new ValidationError("unverified creative recipe graph hash");
      for (const slot of [r.text, r.reference].filter((x): x is NonNullable<typeof x> => x !== undefined)) {
        if (!Object.hasOwn(r.graph, slot.node) || !Object.hasOwn(r.graph[slot.node]!.inputs, slot.input)
          || ["__proto__", "prototype", "constructor"].includes(slot.input)) throw new ValidationError("invalid commissioned recipe binding");
      }
      if (!Object.hasOwn(r.graph, r.outputNode)) throw new ValidationError("missing commissioned output node");
      if (r.reference && r.graph[r.reference.node]?.class_type !== "LoadImage") throw new ValidationError("reference binding must use LoadImage");
    }
  }
  public isConfigured(): boolean { return this.recipes.length > 0; }
  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.options.accessToken}`);
    return resilientFetch(this.base + path, { ...init, headers }, {
      provider: "comfyui_local", operation: path.split("?")[0]!.split("/")[1]!,
      estimatedCostCents: null, maxAttempts: 1,
      ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
  }
  private recipe(model: string, aspect: LocalCreativeRecipe["aspectRatio"], duration?: number): LocalCreativeRecipe {
    const found = this.recipes.filter(r => r.model === model && r.aspectRatio === aspect && r.durationSeconds === duration);
    if (found.length !== 1) throw new PolicyBlockedError("No unique commissioned local recipe for exact model, aspect and duration", "TRANSPORT_UNCONFIGURED", 503);
    return found[0]!;
  }
  private async submit(recipe: LocalCreativeRecipe, text: string, reference?: string): Promise<string> {
    if (!text.trim()) throw new ValidationError("creative prompt required");
    const graph = structuredClone(recipe.graph);
    graph[recipe.text.node]!.inputs[recipe.text.input] = text;
    if (recipe.reference) {
      if (!reference) throw new ValidationError("approved reference image required");
      graph[recipe.reference.node]!.inputs[recipe.reference.input] = reference;
    }
    const res = await this.request("/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: graph }) });
    const data = await res.json() as { prompt_id?: string; node_errors?: Record<string, unknown> };
    if (!data.prompt_id || Object.keys(data.node_errors ?? {}).length) throw new ValidationError("ComfyUI did not accept graph");
    if (!/^[a-zA-Z0-9-]+$/.test(data.prompt_id)) throw new ValidationError("invalid ComfyUI job reference");
    return `${recipe.graphSha256}:${data.prompt_id}`;
  }
  private async output(ref: string, isVideo: boolean): Promise<{ status: "running" | "failed" | "succeeded"; bytes?: Buffer }> {
    const [hash, id, extra] = ref.split(":");
    const recipe = this.recipes.find(r => r.graphSha256 === hash);
    if (!recipe || !id || extra || !/^[a-zA-Z0-9-]+$/.test(id) || Boolean(recipe.durationSeconds) !== isVideo) throw new ValidationError("invalid or uncommissioned ComfyUI job reference");
    const data = await (await this.request(`/history/${id}`)).json() as History;
    const job = data[id];
    if (!job) return { status: "running" };
    if (job.status?.status_str === "error") return { status: "failed" };
    if (!job.status?.completed) return { status: "running" };
    const output = job.outputs?.[recipe.outputNode];
    const assets = isVideo ? (output?.videos ?? output?.gifs) : output?.images;
    if (!assets || assets.length !== 1) throw new ValidationError("completed ComfyUI job has no unique expected output");
    const asset = assets[0]!;
    if (asset.type !== "output" || !asset.filename || /[\\/]/.test(asset.filename) || asset.filename.includes("..") || /(^|[\\/])\.\.([\\/]|$)/.test(asset.subfolder)) throw new ValidationError("unsafe ComfyUI output reference");
    const query = new URLSearchParams({ filename: asset.filename, subfolder: asset.subfolder, type: "output" });
    const res = await this.request(`/view?${query}`);
    const limit = isVideo ? 100 * 1024 * 1024 : 20 * 1024 * 1024;
    const reader = res.body?.getReader();
    if (!reader) throw new ValidationError("missing ComfyUI asset body");
    const chunks: Buffer[] = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) { await reader.cancel(); throw new ValidationError("ComfyUI output exceeds byte limit"); }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
    const bytes = Buffer.concat(chunks);
    if (!(isVideo ? mp4(bytes) : png(bytes))) throw new ValidationError("unexpected ComfyUI output media signature");
    return { status: "succeeded", bytes };
  }
  public async generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const aspect = req.size === "1024x1024" ? "1:1" : req.size === "1024x1536" ? "9:16" : "16:9";
    const recipe = this.recipe(req.model, aspect);
    const ref = await this.submit(recipe, req.prompt);
    const attempts = Math.max(1, Math.min(120, this.options.pollAttempts ?? 60));
    const sleep = this.options.sleepImpl ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    for (let i = 0; i < attempts; i++) {
      const result = await this.output(ref, false);
      if (result.status === "succeeded" && result.bytes) return { provider: "comfyui_local", model: req.model, providerJobRef: ref, mimeType: "image/png", bytes: result.bytes, actualCostCents: null };
      if (result.status === "failed") throw new ValidationError("local image workflow failed");
      if (i + 1 < attempts) await sleep(Math.max(100, this.options.pollIntervalMs ?? 2000));
    }
    throw new ValidationError(`local image job still pending; reconcile job ${ref} before retrying`);
  }
  public async submitVideoJob(req: VideoGenerationRequest): Promise<VideoSubmissionResult> {
    const recipe = this.recipe(req.model, req.aspectRatio, req.durationSeconds);
    let reference: string | undefined;
    if (req.mode === "image_to_video") {
      const bytes = req.keyframe?.bytes;
      if (!recipe.reference || !bytes || !png(bytes) || bytes.length > 10 * 1024 * 1024 || sha(bytes) !== req.keyframeChecksum) throw new ValidationError("approved PNG reference bytes and matching checksum required");
      const form = new FormData();
      const filename = `${sha(bytes)}.png`;
      form.set("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), filename);
      form.set("overwrite", "false");
      const upload = await (await this.request("/upload/image", { method: "POST", body: form })).json() as { name?: string; subfolder?: string; type?: string };
      if (!upload.name || !/^[a-zA-Z0-9_.-]+\.png$/.test(upload.name) || upload.name.includes("..") || upload.subfolder || upload.type !== "input") throw new ValidationError("unexpected local keyframe upload response");
      reference = upload.name;
    } else if (recipe.reference) throw new ValidationError("recipe requires image conditioning");
    return { provider: "comfyui_local", model: req.model, providerJobRef: await this.submit(recipe, req.motionPrompt, reference), status: "queued" };
  }
  public async pollVideoJob(ref: string): Promise<VideoCompletionResult> {
    const result = await this.output(ref, true);
    return { provider: "comfyui_local", providerJobRef: ref, status: result.status, actualCostCents: null, ...(result.bytes ? { bytes: result.bytes, contentType: "video/mp4" } : {}) };
  }
}
