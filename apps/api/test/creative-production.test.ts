import { describe, expect, it } from "vitest";
import { TRINITY_BRAND_DNA, validateBrandDnaAsset, selectConcept, compileImagePrompt,
  compileVideoPrompt, validateCarousel, assertTransition, type CampaignBrief } from "../src/modules/cinema/creative-production.js";

const brief: CampaignBrief = { id: "c1", businessId: "trinity", franchise: "TRINITY_ORIGINALS",
  objective: "desire", audience: "founders", insight: "invisible brands lose", message: "Ordinary is expensive",
  concept: "eclipse manifesto", emotion: "awe", action: "Comment ICON", metaphor: "eclipse ring",
  narrative: "dark to ring", channels: ["instagram"], formats: ["reel", "carousel"],
  brandDnaVersion: 1, budgetCents: 500, metrics: ["saves", "qualified leads"], approvals: ["owner exact batch"] };

describe("creative production", () => {
  it("brand DNA rejects orange flood, bad keyword, missing disclosure", () => {
    const v = validateBrandDnaAsset(TRINITY_BRAND_DNA, { colorsUsed: ["#000000"], fontsUsed: ["Archivo"],
      orangeShare: 0.4, keyword: "BUY", text: "hello", aiDisclosed: false });
    expect(v.length).toBeGreaterThanOrEqual(3);
  });
  it("requires 3 concepts and selects strongest", () => {
    expect(() => selectConcept([{ name: "a", originality: 1, brand: 1, strategy: 1, emotion: 1, visual: 1, feasibility: 1 }])).toThrow();
    const best = selectConcept([0, 1, 2].map((i) => ({ name: `c${i}`, originality: i, brand: i, strategy: i, emotion: i, visual: i, feasibility: i })));
    expect(best.name).toBe("c2");
  });
  it("prompt compilers carry gates and negatives", () => {
    expect(compileImagePrompt(brief, { subject: "founder", environment: "marble", composition: "hero",
      camera: "85mm", lighting: "rim", materials: "leather", palette: "obsidian ivory", tone: "calm", format: "4:5" })).toContain("Negative:");
    expect(compileVideoPrompt(brief, { id: "s1", durationSeconds: 8, subject: "founder", action: "turns",
      environment: "studio", camera: "dolly", lens: "35mm", lighting: "eclipse", startFrame: "dark",
      endFrame: "ring", transition: "cut" }, "ltx_direct")).toContain("video paused");
  });
  it("carousel + workflow gates", () => {
    expect(validateCarousel([{ layout: "hero_statement", headline: "x", body: "y" }]).length).toBeGreaterThan(0);
    expect(() => assertTransition("QUALITY_REVIEW", "APPROVED", { qualityScore: 89 })).toThrow();
    expect(() => assertTransition("APPROVED", "SCHEDULED", { qualityScore: 96 })).toThrow();
    expect(() => assertTransition("APPROVED", "SCHEDULED", { qualityScore: 96, ownerApprovedExactBatch: true })).not.toThrow();
  });
});
