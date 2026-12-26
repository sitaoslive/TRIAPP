import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TRINITY_BRAND_PROFILE, validateBrandUsage } from "../src/modules/cinema/brand-tokens.js";
import {
  FileCreativeProjectStore,
  InMemoryCreativeProjectStore,
} from "../src/modules/cinema/creative-store.js";
import {
  FLAGSHIP_TARGET_SCORE,
  PREMIUM_MINIMUM_SCORE,
  QA_DIMENSIONS,
  evaluateCreativeQa,
  type CreativeQaInput,
} from "../src/modules/cinema/creative-qa.js";
import { CreativeStudioPipeline, type CreativeProject } from "../src/modules/cinema/creative-studio.js";

/**
 * P0-07 / P1-14 blueprint closure: durable store (no silent in-memory
 * production default), video/render completion checksummed from actual
 * bytes, independent §10.2 rubric QA, Trinity/client brand-token enforcement.
 */
const RIGHTS = "a".repeat(64);
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function fullScores(total: number): CreativeQaInput["scores"] {
  // Award full marks, then deduct the shortfall from art_direction.
  const scores: Record<string, number> = {};
  for (const dimension of QA_DIMENSIONS) scores[dimension.id] = dimension.weight;
  scores.art_direction = 15 - (100 - total);
  return scores;
}

function fullEvidence(): CreativeQaInput["evidence"] {
  const evidence: Record<string, string> = {};
  for (const dimension of QA_DIMENSIONS) evidence[dimension.id] = `evidence://${dimension.id}`;
  return evidence;
}

function qaInput(overrides: Partial<CreativeQaInput> = {}): CreativeQaInput {
  return {
    producerId: "creative-studio-pipeline",
    evaluatorId: "sentinel-evaluator",
    evaluatorVersion: "sentinel-qa-v1",
    confidence: 0.9,
    scores: fullScores(95),
    evidence: fullEvidence(),
    rightsEvidenceSha256: RIGHTS,
    provenanceRefs: ["brief://launch", "licence://stock-123"],
    artifactChecksums: ["b".repeat(64)],
    ...overrides,
  };
}

describe("P0-07 §10.2 rubric", () => {
  it("weights are 15/20/15/10/15/10/10/5 and sum to 100", () => {
    expect(QA_DIMENSIONS.map((d) => d.weight)).toEqual([15, 20, 15, 10, 15, 10, 10, 5]);
    expect(QA_DIMENSIONS.reduce((sum, d) => sum + d.weight, 0)).toBe(100);
    expect(PREMIUM_MINIMUM_SCORE).toBe(92);
    expect(FLAGSHIP_TARGET_SCORE).toBe(97);
  });

  it("92 passes premium, 91 fails; flagship needs >96", () => {
    expect(evaluateCreativeQa(qaInput({ scores: fullScores(92) })).passed).toBe(true);
    const below = evaluateCreativeQa(qaInput({ scores: fullScores(91) }));
    expect(below.passed).toBe(false);
    expect(below.failReasons.join(" ")).toMatch(/below premium threshold 92/);
    expect(evaluateCreativeQa(qaInput({ scores: fullScores(94), targetTier: "flagship" })).passed).toBe(false);
    expect(evaluateCreativeQa(qaInput({ scores: fullScores(96), targetTier: "flagship" })).passed).toBe(false);
    expect(evaluateCreativeQa(qaInput({ scores: fullScores(97), targetTier: "flagship" })).passed).toBe(true);
  });

  it("any critical defect forces fail even at 100/100", () => {
    const report = evaluateCreativeQa(qaInput({
      scores: fullScores(100),
      criticalDefects: ["wrong_product_logo_price_or_legal_claim"],
    }));
    expect(report.totalScore).toBe(100);
    expect(report.passed).toBe(false);
    expect(report.criticalDefects).toContain("wrong_product_logo_price_or_legal_claim");
  });

  it("evaluator cannot approve its own generation", () => {
    expect(() => evaluateCreativeQa(qaInput({ evaluatorId: "creative-studio-pipeline" })))
      .toThrow(/cannot approve its own generation/);
  });

  it("rejects disguised self-approval and unknown quality tiers", () => {
    expect(() => evaluateCreativeQa(qaInput({ evaluatorId: " CREATIVE-STUDIO-PIPELINE " })))
      .toThrow(/cannot approve its own generation/);
    expect(() => evaluateCreativeQa(qaInput({ targetTier: "unknown" as CreativeQaInput["targetTier"] })))
      .toThrow(/unknown creative QA target tier/);
  });

  it("missing provenance/rights linkage is a critical defect", () => {
    for (const overrides of [
      { rightsEvidenceSha256: undefined },
      { provenanceRefs: [] },
      { provenanceRefs: ["brief://launch", " "] },
      { artifactChecksums: [] },
      { artifactChecksums: ["not-a-hash"] },
    ]) {
      const report = evaluateCreativeQa(qaInput({ scores: fullScores(100), ...overrides }));
      expect(report.passed).toBe(false);
      expect(report.criticalDefects).toContain("rights_provenance_not_linked");
    }
  });

  it("missing evidence or score fails; out-of-range score throws", () => {
    const evidence = fullEvidence();
    delete evidence.art_direction;
    expect(evaluateCreativeQa(qaInput({ evidence })).passed).toBe(false);
    const scores = fullScores(95);
    delete scores.creative_concept;
    expect(evaluateCreativeQa(qaInput({ scores })).passed).toBe(false);
    expect(() => evaluateCreativeQa(qaInput({ scores: { ...fullScores(95), art_direction: 16 } })))
      .toThrow(/between 0 and 15/);
  });
});

describe("P1-14 brand tokens", () => {
  it("Trinity tokens pass (case/weight-insensitive), off-brand fails", () => {
    expect(validateBrandUsage(TRINITY_BRAND_PROFILE, {
      colorsUsed: ["#000000", "#161616", "#ff6a00", "#F4F3EF", "#B3B3B3"],
      fontsUsed: ["Archivo ExtraBold", "Inter", "Cormorant Garamond"],
    })).toEqual([]);
    const violations = validateBrandUsage(TRINITY_BRAND_PROFILE, {
      colorsUsed: ["#FF6A00", "#00FF00"],
      fontsUsed: ["Comic Sans"],
    });
    expect(violations.map((v) => v.kind)).toEqual(["off_palette_color", "off_brand_font"]);
  });

  it("client brand override is preserved; Trinity orange is then a violation", () => {
    const client = { brandId: "client-acme", colors: ["#123456", "#FFFFFF"], fonts: ["Helvetica"] };
    expect(validateBrandUsage(client, { colorsUsed: ["#123456"], fontsUsed: ["Helvetica"] })).toEqual([]);
    const violations = validateBrandUsage(client, { colorsUsed: ["#FF6A00"], fontsUsed: ["Archivo"] });
    expect(violations).toHaveLength(2);
    expect(violations[0]?.detail).toMatch(/client identity must be preserved/);
  });

  it("undeclared usage is flagged, never silently compliant", () => {
    expect(validateBrandUsage(TRINITY_BRAND_PROFILE, undefined)[0]?.kind).toBe("usage_not_declared");
  });

  it("brand violations fail the rubric", () => {
    const report = evaluateCreativeQa(qaInput({
      scores: fullScores(100),
      brandViolations: validateBrandUsage(TRINITY_BRAND_PROFILE, {
        colorsUsed: ["#00FF00"], fontsUsed: ["Inter"],
      }),
    }));
    expect(report.passed).toBe(false);
    expect(report.failReasons.join(" ")).toMatch(/brand token violations/);
  });
});

describe("P0-07 durable store", () => {
  it("production default is unconfigured and fails closed, never silent Map", () => {
    const previous = process.env.CREATIVE_STUDIO_STORE_PATH;
    delete process.env.CREATIVE_STUDIO_STORE_PATH;
    try {
      const studio = new CreativeStudioPipeline({});
      expect(studio.storeKind).toBe("unconfigured");
      expect(() => studio.createProject({
        workspaceId: "ws_1", title: "Launch",
        script: "A clear script about the product and its verified benefits.",
      })).toThrow(/durable store is not configured/);
    } finally {
      if (previous !== undefined) process.env.CREATIVE_STUDIO_STORE_PATH = previous;
    }
  });

  it("Map injection is labelled an explicit test double", () => {
    const studio = new CreativeStudioPipeline({ store: new Map<string, CreativeProject>() });
    expect(studio.storeKind).toBe("in_memory_test_double");
  });

  it("file store persists projects + idempotency across instances", () => {
    const dir = mkdtempSync(join(tmpdir(), "creative-store-"));
    const storePath = join(dir, "projects.json");
    const first = new CreativeStudioPipeline({ storePath });
    expect(first.storeKind).toBe("durable_file");
    const project = first.createProject({
      workspaceId: "ws_1", title: "Launch",
      script: "A clear script about the product and its verified benefits.",
      rightsEvidenceSha256: RIGHTS, provenanceRefs: ["brief://launch"],
    });
    const second = new CreativeStudioPipeline({
      store: new FileCreativeProjectStore<CreativeProject>(storePath),
    });
    expect(second.getProject(project.id).title).toBe("Launch");
    const again = second.createProject({
      workspaceId: "ws_1", title: "Launch",
      script: "A clear script about the product and its verified benefits.",
    });
    expect(again.id).toBe(project.id);
    expect(second.listProjects("ws_1")).toHaveLength(1);
  });

  it("corrupt durable store fails loud instead of resetting", () => {
    const dir = mkdtempSync(join(tmpdir(), "creative-store-"));
    const storePath = join(dir, "projects.json");
    writeFileSync(storePath, "{not json", "utf8");
    const studio = new CreativeStudioPipeline({ storePath });
    expect(() => studio.listProjects()).toThrow(/corrupt/);
  });
});

function fakeProviders(videoBytes: Buffer, renderBytes: Buffer) {
  let polls = 0;
  return {
    store: new InMemoryCreativeProjectStore<CreativeProject>(),
    approveKeyframe: async () => true,
    imageProvider: {
      isConfigured: () => true,
      generateImage: async () => ({
        provider: "openai_images" as const, model: "gpt-image-1",
        providerJobRef: "img_1", mimeType: "image/png" as const,
        bytes: Buffer.from("png-bytes"), actualCostCents: 8,
      }),
    },
    videoProvider: {
      isConfigured: () => true,
      submitVideoJob: async () => ({
        provider: "ltx_direct" as const, model: "ltx-video-pro",
        providerJobRef: "vid_job_1", status: "queued" as const,
      }),
      pollVideoJob: async (providerJobRef: string) => {
        polls += 1;
        return polls === 1
          ? { provider: "ltx_direct", providerJobRef, status: "running" as const, actualCostCents: null }
          : {
              provider: "ltx_direct", providerJobRef, status: "succeeded" as const,
              bytes: videoBytes, contentType: "video/mp4", actualCostCents: 12,
            };
      },
    },
    renderProvider: {
      render: async () => ({
        providerJobRef: "render_1",
        outputBytes: renderBytes,
        outputChecksumSha256: sha256(renderBytes),
        actualCostCents: 5,
      }),
    },
    publisher: {
      publish: async () => ({ publishRef: "post_99", status: "scheduled" }),
    },
  };
}

describe("P0-07 pipeline byte-verified completion + rubric QA", () => {
  it("video submit has no checksum; completion records checksum of actual bytes", async () => {
    const videoBytes = Buffer.from("real-video-bytes");
    const renderBytes = Buffer.from("real-render-bytes");
    const studio = new CreativeStudioPipeline(fakeProviders(videoBytes, renderBytes));
    const project = studio.createProject({
      workspaceId: "ws_1", title: "Launch",
      script: "A clear script about the product and its verified benefits for teams.",
      rightsEvidenceSha256: RIGHTS,
      provenanceRefs: ["brief://launch", "licence://stock-123"],
      brandUsage: { colorsUsed: ["#000000", "#FF6A00", "#F4F3EF"], fontsUsed: ["Archivo", "Inter"] },
    });
    await studio.generateAssets(project.id, { imagePrompt: "hero", motionPrompt: "dolly" });
    const submitted = studio.getProject(project.id).assets.find((a) => a.kind === "video");
    expect(submitted?.status).toBe("submitted");
    expect(submitted?.checksumSha256).toBeUndefined();
    // Render is blocked until the video bytes are verified in custody.
    await expect(studio.render(project.id)).rejects.toThrow(/not byte-verified/);

    const running = await studio.completeVideoAsset(project.id);
    expect(running.assets.find((a) => a.kind === "video")?.status).toBe("submitted");
    const completed = await studio.completeVideoAsset(project.id);
    const video = completed.assets.find((a) => a.kind === "video");
    expect(video?.status).toBe("completed");
    expect(video?.checksumSha256).toBe(sha256(videoBytes));
    expect(video?.sizeBytes).toBe(videoBytes.byteLength);
    expect(video?.completedAt).toBeTruthy();

    await studio.render(project.id);
    // Deterministic checks alone cannot pass QA anymore.
    const noRubric = studio.runQa(project.id);
    expect(noRubric.stage).toBe("qa_failed");
    expect(noRubric.qaChecks.find((c) => c.id === "independent_rubric")?.passed).toBe(false);
    // Self-evaluation is a hard error.
    expect(() => studio.runQa(project.id, {
      evaluatorId: "creative-studio-pipeline", evaluatorVersion: "v1", confidence: 1,
      scores: fullScores(100), evidence: fullEvidence(),
    })).toThrow(/cannot approve its own generation/);
    // Independent rubric at premium threshold passes; report is persisted.
    const qa = studio.runQa(project.id, {
      evaluatorId: "sentinel-evaluator", evaluatorVersion: "sentinel-qa-v1", confidence: 0.9,
      scores: fullScores(94), evidence: fullEvidence(),
    });
    expect(qa.stage).toBe("qa_passed");
    expect(qa.qaReport?.totalScore).toBe(94);
    expect(qa.qaReport?.artifactChecksums).toContain(sha256(videoBytes));
    expect(qa.qaReport?.artifactChecksums).toContain(sha256(renderBytes));

    studio.approve(project.id, { ownerApproved: true });
    const published = await studio.publish(project.id, { channel: "instagram", ownerApproved: true });
    expect(published.stage).toBe("published");
  });

  it("render rejects metadata-only output and claimed-hash mismatch", async () => {
    const videoBytes = Buffer.from("video");
    for (const renderProvider of [
      { render: async () => ({ providerJobRef: "r1", outputChecksumSha256: "b".repeat(64), sizeBytes: 10, actualCostCents: 5 }) },
      {
        render: async () => ({
          providerJobRef: "r1", outputBytes: Buffer.from("actual"),
          outputChecksumSha256: "b".repeat(64), actualCostCents: 5,
        }),
      },
    ]) {
      const deps = { ...fakeProviders(videoBytes, Buffer.from("x")), renderProvider };
      const studio = new CreativeStudioPipeline(deps);
      const project = studio.createProject({
        workspaceId: "ws_1", title: `Render ${Math.random()}`,
        script: "A clear script about the product and its verified benefits for teams.",
        rightsEvidenceSha256: RIGHTS, provenanceRefs: ["brief://x"],
        brandUsage: { colorsUsed: ["#FF6A00"], fontsUsed: ["Inter"] },
      });
      await studio.generateAssets(project.id, { imagePrompt: "x", motionPrompt: "y" });
      await studio.completeVideoAsset(project.id);
      await studio.completeVideoAsset(project.id);
      await expect(studio.render(project.id)).rejects.toThrow(/metadata-only|does not match/);
      expect(studio.getProject(project.id).stage).toBe("failed");
    }
  });

  it("brand violations are flagged in QA and block approval", async () => {
    const studio = new CreativeStudioPipeline(fakeProviders(Buffer.from("v"), Buffer.from("r")));
    const project = studio.createProject({
      workspaceId: "ws_1", title: "Off brand",
      script: "A clear script about the product and its verified benefits for teams.",
      rightsEvidenceSha256: RIGHTS, provenanceRefs: ["brief://x"],
      brandUsage: { colorsUsed: ["#00FF00"], fontsUsed: ["Comic Sans"] },
    });
    expect(project.brandViolations).toHaveLength(2);
    await studio.generateAssets(project.id, { imagePrompt: "x", motionPrompt: "y" });
    await studio.completeVideoAsset(project.id);
    await studio.completeVideoAsset(project.id);
    await studio.render(project.id);
    const qa = studio.runQa(project.id, {
      evaluatorId: "sentinel-evaluator", evaluatorVersion: "v1", confidence: 0.9,
      scores: fullScores(100), evidence: fullEvidence(),
    });
    expect(qa.stage).toBe("qa_failed");
    expect(qa.qaChecks.find((c) => c.id === "brand_tokens")?.passed).toBe(false);
    expect(() => studio.approve(project.id, { ownerApproved: true })).toThrow(/QA must pass/);
  });

  it("client brand project passes QA with client tokens, not Trinity's", async () => {
    const studio = new CreativeStudioPipeline(fakeProviders(Buffer.from("v"), Buffer.from("r")));
    const project = studio.createProject({
      workspaceId: "ws_1", title: "Client work",
      script: "A clear script about the product and its verified benefits for teams.",
      rightsEvidenceSha256: RIGHTS, provenanceRefs: ["brief://client"],
      brandProfile: { brandId: "client-acme", colors: ["#123456"], fonts: ["Helvetica"] },
      brandUsage: { colorsUsed: ["#123456"], fontsUsed: ["Helvetica"] },
    });
    await studio.generateAssets(project.id, { imagePrompt: "x", motionPrompt: "y" });
    await studio.completeVideoAsset(project.id);
    await studio.completeVideoAsset(project.id);
    await studio.render(project.id);
    const qa = studio.runQa(project.id, {
      evaluatorId: "sentinel-evaluator", evaluatorVersion: "v1", confidence: 0.9,
      scores: fullScores(93), evidence: fullEvidence(),
    });
    expect(qa.stage).toBe("qa_passed");
  });
});
