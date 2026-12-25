import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { LtxDirectVideoAdapter } from "../src/modules/cinema/providers.js";
import { ComfyUiCreativeAdapter, type LocalCreativeRecipe } from "../src/modules/cinema/comfyui-provider.js";
import { CreativeStudioPipeline } from "../src/modules/cinema/creative-studio.js";
const checksum = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const still = Buffer.from([137,80,78,71,13,10,26,10,1]);
const film = Buffer.from("0000ftypisom000000");
const video = { model: "ltx-video-pro", mode: "image_to_video" as const, motionPrompt: "slow orbit", durationSeconds: 8, aspectRatio: "9:16" as const, idempotencyKey: "shot-1", keyframe: { bytes: still, mimeType: "image/png" as const }, keyframeChecksum: checksum(still) };
describe("Cinema Omni reference-conditioned production", () => {
  it("sends actual keyframe data to LTX V2 and polls documented endpoint", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ id: "j1" }))
      .mockResolvedValueOnce(Response.json({ status: "completed", result: { video_url: "https://cdn.example.com/shot.mp4" } }))
      .mockResolvedValueOnce(new Response(film, { headers: { "content-type": "video/mp4" } }));
    const adapter = new LtxDirectVideoAdapter({ apiKey: "test-value", fetchImpl });
    const job = await adapter.submitVideoJob(video);
    const [url, request] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.ltx.io/v2/image-to-video");
    expect(JSON.parse(String(request?.body))).toMatchObject({ image_uri: `data:image/png;base64,${still.toString("base64")}`, model: "ltx-2-5-pro", resolution: "1080x1920" });
    expect(job.status).toBe("queued");
    expect((await adapter.pollVideoJob(job.providerJobRef)).bytes).toEqual(film);
    expect(fetchImpl.mock.calls[1]![0]).toBe("https://api.ltx.io/v2/image-to-video/j1");
  });
  it("rejects mismatched keyframe before any network mutation", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const adapter = new LtxDirectVideoAdapter({ apiKey: "test-value", fetchImpl });
    await expect(adapter.submitVideoJob({ ...video, keyframeChecksum: "a".repeat(64) })).rejects.toThrow(/checksum mismatch/);
    await expect(adapter.submitVideoJob({ ...video, durationSeconds: 5 })).rejects.toThrow(/unsupported duration/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("does not animate until independent review approves actual bytes", async () => {
    const submit = vi.fn(async () => ({ provider: "ltx_direct" as const, providerJobRef: "job", model: "ltx-2-5-pro", status: "queued" as const }));
    const studio = new CreativeStudioPipeline({
      store: new Map(),
      imageProvider: { generateImage: async () => ({ provider: "openai_images", model: "gpt-image-1", providerJobRef: "still", bytes: still, mimeType: "image/png", actualCostCents: 0 }) },
      videoProvider: { submitVideoJob: submit },
      approveKeyframe: async ({ bytes, checksum: hash }) => { expect(checksum(bytes)).toBe(hash); return false; },
    });
    const p = studio.createProject({ workspaceId: "w1", title: "Hero", script: "A cinematic original product story." });
    await expect(studio.generateAssets(p.id, { imagePrompt: "hero", motionPrompt: "orbit" })).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    expect(submit).not.toHaveBeenCalled();
    expect(studio.getProject(p.id).assets[0]?.checksumSha256).toBe(checksum(still));
  });
  it("uploads the reference and binds it to reviewed local graph before dispatch", async () => {
    const graph = { "1": { class_type: "CLIPTextEncode", inputs: { text: "" } }, "2": { class_type: "LoadImage", inputs: { image: "" } }, "3": { class_type: "SaveVideo", inputs: {} } };
    const recipe: LocalCreativeRecipe = { model: "local-ltx", graph, graphSha256: checksum(JSON.stringify(graph)), text: { node: "1", input: "text" }, reference: { node: "2", input: "image" }, outputNode: "3", aspectRatio: "9:16", durationSeconds: 8 };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ name: "input.png", subfolder: "", type: "input" }))
      .mockResolvedValueOnce(Response.json({ prompt_id: "job-1" }))
      .mockResolvedValueOnce(Response.json({ "job-1": { status: { completed: true }, outputs: { "3": { videos: [{ filename: "out.mp4", subfolder: "", type: "output" }] } } } }))
      .mockResolvedValueOnce(new Response(film));
    const adapter = new ComfyUiCreativeAdapter({ baseUrl: "https://gpu.example.com", accessToken: "test-value", recipes: [recipe], fetchImpl });
    const job = await adapter.submitVideoJob({ ...video, model: "local-ltx" });
    const [, request] = fetchImpl.mock.calls[1]!;
    const posted = JSON.parse(String(request?.body));
    expect(posted.prompt["2"].inputs.image).toBe("input.png");
    expect(posted.prompt["1"].inputs.text).toBe(video.motionPrompt);
    expect((await adapter.pollVideoJob(job.providerJobRef)).bytes).toEqual(film);
    expect(graph["2"].inputs.image).toBe("");
  });
});
