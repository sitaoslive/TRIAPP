import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { QA_DIMENSIONS, type CreativeQaInput } from "../src/modules/cinema/creative-qa.js";
import {
  generateDraftPng,
  generateDraftSvg,
  inspectAssetBytes,
  runCreativeSandboxPipeline,
  type CreativeSandboxInput,
} from "../src/modules/cinema/creative-sandbox.js";
import {
  buildYouTubeUploadReadyPackage,
  type YouTubePackageInput,
} from "../src/modules/youtube/youtube-package.js";
import { KdpEngine, verifyKdpPdf } from "../src/modules/revenue-engine/kdp.js";
import {
  generateSandboxBookFiles,
  runKdpSandboxPipeline,
  verifySandboxBookFiles,
  verifyStoreZip,
  type KdpSandboxInput,
} from "../src/modules/revenue-engine/kdp-sandbox.js";

/**
 * Layer 8 sandbox pipelines (blueprint §10-12): end-to-end deterministic
 * local proofs. No external APIs, no publishing, no spend. Generated
 * binaries are written to a tmp dir only — never committed.
 */
const NOW = "2026-12-22T12:00:00.000Z";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function scoresFor(total: number): CreativeQaInput["scores"] {
  const scores: Record<string, number> = {};
  for (const dimension of QA_DIMENSIONS) scores[dimension.id] = dimension.weight;
  scores.art_direction = 15 - (100 - total);
  return scores;
}
function fullEvidence(): CreativeQaInput["evidence"] {
  const evidence: Record<string, string> = {};
  for (const dimension of QA_DIMENSIONS) evidence[dimension.id] = `sandbox-evidence://${dimension.id}`;
  return evidence;
}

const creativeInput = (overrides: Partial<CreativeSandboxInput> = {}): CreativeSandboxInput => ({
  brief: { title: "Cozy Corners", subtitle: "Original coloring plates", widthPx: 540, heightPx: 540 },
  producerId: "creative-sandbox-generator",
  evaluatorId: "sentinel-independent-evaluator",
  evaluatorVersion: "sandbox-evaluator-v1",
  confidence: 0.8,
  scores: scoresFor(95),
  evidence: fullEvidence(),
  rightsRecord: {
    origin: "deterministic local pure-TS generation, no third-party assets",
    license: "original work, owner-held",
    recordedBy: "creative-sandbox-pipeline",
  },
  generatedAt: NOW,
  ...overrides,
});

describe("Layer 8 creative sandbox pipeline (§10)", () => {
  it("generates deterministic original SVG+PNG drafts and a passing DRAFT/SYNTHETIC package", () => {
    const first = runCreativeSandboxPipeline(creativeInput());
    const second = runCreativeSandboxPipeline(creativeInput());
    expect(first.status).toBe("DRAFT_PACKAGE_READY");
    expect(first.labels).toEqual(["DRAFT", "SYNTHETIC"]);
    expect(first.publication).toBe("NOT_PUBLISHED");
    expect(first.assets.map((a) => a.sha256)).toEqual(second.assets.map((a) => a.sha256));
    expect(first.inspections.every((i) => i.decodable)).toBe(true);
    expect(first.qa.passed).toBe(true);
    expect(first.qa.totalScore).toBe(95);
    expect(first.qa.evaluatorId).not.toBe(first.qa.producerId);
    expect(first.manifest?.labels).toEqual(["DRAFT", "SYNTHETIC"]);
    expect(JSON.stringify(first.manifest)).toContain("not a claim of artistic quality");

    const dir = mkdtempSync(join(tmpdir(), "creative-sandbox-"));
    try {
      for (const asset of first.assets) {
        writeFileSync(join(dir, asset.filename), asset.bytes);
        expect(sha256(readFileSync(join(dir, asset.filename)))).toBe(asset.sha256);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("wrong brand colour fails closed with brand violations and no package", () => {
    const result = runCreativeSandboxPipeline(
      creativeInput({
        brief: {
          title: "Cozy Corners", subtitle: "Original coloring plates",
          widthPx: 270, heightPx: 270, colorOverrides: { accent: "#00FF00" },
        },
      }),
    );
    expect(result.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(result.manifest).toBeNull();
    expect(result.qa.brandViolations.some((v) => v.kind === "off_palette_color")).toBe(true);
    expect(result.qa.failReasons.join(" ")).toContain("brand token violations");
  });

  it("missing rights record fails closed (rights/provenance not linked)", () => {
    const input = creativeInput();
    delete input.rightsRecord;
    const result = runCreativeSandboxPipeline(input);
    expect(result.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(result.qa.criticalDefects).toContain("rights_provenance_not_linked");
  });

  it("evaluator == producer is rejected outright", () => {
    expect(() =>
      runCreativeSandboxPipeline(creativeInput({ evaluatorId: "creative-sandbox-generator" })),
    ).toThrow(/cannot approve its own generation/);
  });

  it("corrupted PNG bytes fail decode inspection and QA", () => {
    const png = generateDraftPng({ title: "X", subtitle: "Y", widthPx: 128, heightPx: 128 });
    const corrupted = Buffer.from(png.bytes);
    corrupted[corrupted.byteLength - 30] = (corrupted[corrupted.byteLength - 30] as number) ^ 0xff;
    const inspection = inspectAssetBytes("png", corrupted, png.sha256);
    expect(inspection.decodable).toBe(false);
    expect(inspection.errors.length).toBeGreaterThan(0);

    const svg = generateDraftSvg({ title: "Cozy Corners", subtitle: "Original coloring plates", widthPx: 270, heightPx: 270 });
    const result = runCreativeSandboxPipeline(
      creativeInput({
        suppliedAssets: [
          { filename: svg.filename, format: "svg", bytes: svg.bytes, claimedSha256: svg.sha256 },
          { filename: png.filename, format: "png", bytes: corrupted, claimedSha256: png.sha256 },
        ],
      }),
    );
    expect(result.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(result.qa.criticalDefects).toContain("corrupted_asset_or_decode_failure");
  });

  it("critical defect blocks even a high rubric score; below-92 also blocks", () => {
    const defect = runCreativeSandboxPipeline(
      creativeInput({ criticalDefects: ["unreadable_mandatory_text"] }),
    );
    expect(defect.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(defect.qa.totalScore).toBe(95);
    const low = runCreativeSandboxPipeline(creativeInput({ scores: scoresFor(88) }));
    expect(low.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(low.qa.failReasons.join(" ")).toContain("below premium threshold 92");
  });
});

const rights = {
  evidenceSha256: "a".repeat(64),
  provenanceSource: "original synthetic script generated locally in sandbox",
  verifiedBy: "sentinel-independent-evaluator",
};
const youtubeInput = (overrides: Partial<YouTubePackageInput> = {}): YouTubePackageInput => ({
  title: "How Original Coloring Books Are Made",
  description: "A walkthrough of an original, rights-cleared coloring book pipeline.",
  tags: ["coloring book", "publishing"],
  language: "en",
  syntheticDisclosure: "Narration and visuals in this draft are synthetic and disclosed as such.",
  segments: [
    { startSec: 0, endSec: 45, chapterTitle: "Hook", narration: "Here is how an original plate starts.", visualDirection: "Original line art drawing itself", licenseType: "original_trinity", rightsEvidence: rights, syntheticOrAltered: true },
    { startSec: 45, endSec: 180, chapterTitle: "Rights first", narration: "Every asset carries provenance before production.", visualDirection: "Rights ledger on screen", licenseType: "original_trinity", rightsEvidence: rights },
    { startSec: 180, endSec: 360, chapterTitle: "Print preflight", narration: "Trim, bleed and embedded fonts are checked from actual bytes.", visualDirection: "Preflight report walkthrough", licenseType: "original_trinity", rightsEvidence: rights },
    { startSec: 360, endSec: 420, chapterTitle: "Honest next steps", narration: "Manual publishing, proof copy, then real analytics.", visualDirection: "Checklist close-up", licenseType: "original_trinity", rightsEvidence: rights },
  ],
  generatedAt: NOW,
  ...overrides,
});

describe("Layer 8 YouTube upload-ready package (§11)", () => {
  it("builds script/storyboard/metadata/chapters/SRT/VTT with hashed manifest, NOT uploaded", () => {
    const result = buildYouTubeUploadReadyPackage(youtubeInput());
    expect(result.status).toBe("UPLOAD_READY_PACKAGE_NOT_UPLOADED");
    expect(result.uploaded).toBe(false);
    expect(result.oauth).toBe("NOT_USED");
    expect(result.analytics).toBe("UNKNOWN");
    expect(result.verifiedRevenueCents).toBe(0);
    const byName = new Map(result.files.map((f) => [f.filename, f]));
    expect([...byName.keys()].sort()).toEqual([
      "chapters.txt", "metadata.json", "rights-ledger.json",
      "script.md", "storyboard.md", "subtitles.srt", "subtitles.vtt",
    ]);
    for (const file of result.files) {
      expect(sha256(Buffer.from(file.content, "utf8"))).toBe(file.sha256);
    }
    expect(byName.get("chapters.txt")?.content).toContain("00:00 Hook");
    expect(byName.get("chapters.txt")?.content).toContain("06:00 Honest next steps");
    expect(byName.get("subtitles.srt")?.content).toContain("00:00:45,000 --> 00:03:00,000");
    expect(byName.get("subtitles.vtt")?.content).toContain("WEBVTT");
    expect(byName.get("metadata.json")?.content).toContain("Disclosure:");
    expect(result.manifest?.status).toBe("UPLOAD_READY_PACKAGE_NOT_UPLOADED");
  });

  it("unauthorized clip and reused-without-commentary segments are blocked", () => {
    const base = youtubeInput();
    const unauthorized = buildYouTubeUploadReadyPackage({
      ...base,
      segments: base.segments.map((s, i) =>
        i === 1 ? { ...s, licenseType: "unauthorized_viral_clip" as const } : s),
    });
    expect(unauthorized.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(unauthorized.blockReasons.join(" ")).toContain("unauthorized viral clip");
    expect(unauthorized.files).toEqual([]);

    const reused = buildYouTubeUploadReadyPackage({
      ...base,
      segments: base.segments.map((s, i) =>
        i === 2 ? { ...s, reusedContent: true, substantiveOriginalCommentary: false } : s),
    });
    expect(reused.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(reused.blockReasons.join(" ")).toContain("reused content without substantive original commentary");
  });

  it("missing rights evidence, missing disclosure and misleading claims block", () => {
    const base = youtubeInput();
    const noRights = buildYouTubeUploadReadyPackage({
      ...base,
      segments: base.segments.map((s, i) => (i === 0 ? { ...s, rightsEvidence: undefined } : s)),
    });
    expect(noRights.blockReasons.join(" ")).toContain("rights evidence missing");

    const noDisclosure = buildYouTubeUploadReadyPackage({ ...base, syntheticDisclosure: undefined });
    expect(noDisclosure.blockReasons.join(" ")).toContain("disclosure");

    const misleading = buildYouTubeUploadReadyPackage({
      ...base, title: "Guaranteed viral income with coloring books",
    });
    expect(misleading.status).toBe("BLOCKED_FAIL_CLOSED");
    expect(misleading.blockReasons.join(" ")).toContain("misleading claim");
  });
});

const kdpInput = (overrides: Partial<KdpSandboxInput> = {}): KdpSandboxInput => ({
  workspaceId: "ws_sandbox",
  businessId: "biz_sandbox",
  title: "Cozy Corners",
  subtitle: "Botanical Coloring Book",
  authorName: "Trinity Studio",
  description: "Ten original botanical plates to color, single-sided pages.",
  keywords: ["coloring book", "botanical", "relaxation"],
  bisacCategories: ["ART / Coloring Books"],
  listPriceMinor: 1499,
  generatedAt: NOW,
  ...overrides,
});

describe("Layer 8 KDP + digital product sandbox (§12)", () => {
  it("generates actual interior+cover PDFs passing byte preflight and engine manual package", () => {
    const result = runKdpSandboxPipeline(kdpInput());
    expect(result.status).toBe("SANDBOX_PACKAGE_READY_MANUAL_PUBLISH_ONLY");
    expect(result.published).toBe(false);
    expect(result.asin).toBeNull();
    expect(result.royaltyClaim).toBe("NOT_CLAIMED");
    expect(result.revenueUsd).toBe(0);

    const { interior, cover } = result.verification;
    expect(interior.errors).toEqual([]);
    expect(interior.passed).toBe(true);
    expect(interior.pageCount).toBe(24);
    expect(interior.pageSizesIn[0]).toEqual({ widthIn: 8.625, heightIn: 11.25 });
    expect(interior.blankPages).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
    expect(interior.fonts).toEqual([
      { baseFont: "TrinitySandboxStroke", embedded: true, standard14: false },
    ]);
    expect(cover.errors).toEqual([]);
    expect(cover.pageCount).toBe(1);
    expect(cover.pageSizesIn[0]?.heightIn).toBe(11.25);

    // Deterministic bytes, written to tmp only.
    const again = generateSandboxBookFiles(kdpInput());
    expect(again.interior.sha256).toBe(result.files.interior.sha256);
    expect(again.cover.sha256).toBe(result.files.cover.sha256);
    const dir = mkdtempSync(join(tmpdir(), "kdp-sandbox-"));
    try {
      writeFileSync(join(dir, "interior.pdf"), result.files.interior.bytes);
      writeFileSync(join(dir, "cover.pdf"), result.files.cover.bytes);
      expect(sha256(readFileSync(join(dir, "interior.pdf")))).toBe(result.files.interior.sha256);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(result.engineManifest?.mode).toBe("manual_required");
    expect(result.engineManifest?.preflightRulesVersion).toBe("kdp-byte-preflight-v1");
    expect(result.engineManifest?.files.map((f) => f.role).sort()).toEqual(["cover_pdf", "interior_pdf"]);
    expect(result.checklist.join(" ")).toContain("ASIN");
  });

  it("digital ZIP verifies by CRC with manifest/license/preview; sample stays not publish-ready", () => {
    const result = runKdpSandboxPipeline(kdpInput());
    const digital = result.digitalProduct;
    expect(digital).not.toBeNull();
    expect(digital?.zipVerification.passed).toBe(true);
    expect(digital?.zipVerification.entries.map((e) => e.filename)).toEqual([
      "interior.pdf", "preview.svg", "LICENSE.txt", "manifest.json",
    ]);
    expect(digital?.product.isSample).toBe(true);
    expect(digital?.product.status).toBe("draft");
    expect(digital?.product.verifiedActuals.pageCount).toBe(24);
    expect(digital?.entitlement.linkIssued).toBe(false);

    const corruptedZip = Buffer.from(digital?.zip.bytes as Buffer);
    corruptedZip[60] = (corruptedZip[60] as number) ^ 0xff;
    expect(verifyStoreZip(corruptedZip).passed).toBe(false);
  });

  it("wrong trim is rejected by actual-bytes preflight", () => {
    const wrongTrim = generateSandboxBookFiles(
      kdpInput({ specs: { trimWidthIn: 6, trimHeightIn: 9, illustrationCount: 10, pageCount: 24, singleSided: true, bleed: true } }),
    );
    const verification = verifyKdpPdf({
      role: "interior_pdf",
      filename: "interior.pdf",
      bytes: wrongTrim.interior.bytes,
      expectedPageCount: 24,
      expectedWidthIn: 8.625,
      expectedHeightIn: 11.25,
      trimWidthIn: 8.5,
      trimHeightIn: 11,
      bleedIn: 0.125,
      gutterMarginIn: 0.375,
      outsideMarginMinIn: 0.375,
      topBottomMarginMinIn: 0.375,
      singleSided: true,
    });
    expect(verification.passed).toBe(false);
    expect(verification.errors.join(" ")).toContain("!= expected 8.625x11.25in");
  });

  it("corrupt/truncated PDF is rejected; metadata-only package is rejected by the engine", () => {
    const files = generateSandboxBookFiles(kdpInput());
    const truncated = files.interior.bytes.subarray(0, Math.floor(files.interior.bytes.byteLength / 2));
    const corrupt = verifySandboxBookFiles({
      ...files,
      interior: { ...files.interior, bytes: Buffer.from(truncated) },
    });
    expect(corrupt.interior.passed).toBe(false);
    expect(corrupt.interior.errors.length).toBeGreaterThan(0);

    const engine = new KdpEngine();
    const project = engine.createProject({
      workspaceId: "ws_sandbox", businessId: "biz_sandbox", category: "adult_coloring",
      workingTitle: "Cozy Corners", authorName: "Trinity Studio",
      specs: { illustrationCount: 10, pageCount: 24, singleSided: true, bleed: true },
      actor: "sandbox-test",
    });
    engine.setMetadata("ws_sandbox", project.id, {
      description: "Ten original botanical plates.",
      keywords: ["coloring book"],
      bisacCategories: ["ART / Coloring Books"],
      listPriceMinor: 1499,
      aiDeclaration: { text: "ai_generated", images: "ai_generated", translations: "none", tools: ["sandbox"] },
    });
    engine.runRightsScreen("ws_sandbox", project.id);
    engine.runPreflight("ws_sandbox", project.id);
    engine.quoteRoyalty("ws_sandbox", project.id, { marketplace: "US" });
    expect(() =>
      engine.generatePublishingPackage({
        workspaceId: "ws_sandbox",
        projectId: project.id,
        files: [
          { role: "interior_pdf", filename: "interior.pdf", sha256: files.interior.sha256 },
          { role: "cover_pdf", filename: "cover.pdf", sha256: files.cover.sha256 },
        ],
      }),
    ).toThrow(/metadata-only package claim rejected/);
  });
});
