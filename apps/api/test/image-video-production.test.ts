import { describe, expect, it } from "vitest";
import {
  TRINITY_AD_BRAND_DNA, validateTrinityAdAsset, validateStoryPlan,
  continuityFingerprint, validateContinuity, validateCountsAndClaims,
  buildTypographySpec, compileTrinityAdImagePrompt, compileSceneVideoPrompt,
  validateReelPlan, routeAndEstimate, assertGenerationGate, evaluateFlagshipQa,
  type StoryPlan, type ContinuityBible, type ReelPlan,
} from "../src/modules/cinema/image-video-production.js";

const story: StoryPlan = {
  id: "n1", hookFirstSecond: "phone lights up at midnight", shown: "macro phone, bubbles dissolving",
  subject: "phone on obsidian nightstand", turn: "farthest bubble dissolves = lost sale",
  proofOrPunchline: "automation would have replied", ask: "Comment MAP", keyword: "MAP",
  language: "en", heroConcept: "midnight-reply", saveOrShareAsset: "automation map checklist",
  dmDeliveryTested: true,
};
const bible: ContinuityBible = {
  subjects: [{ id: "phone", kind: "product", designLock: "matte black slab", wardrobeOrMaterials: "glass/obsidian", proportions: "19.5:9" }],
  environmentLock: "black marble nightstand", lightingLock: "eclipse rim",
  lockedCounts: { bubbles: 4 },
};
const sha = "a".repeat(64);
const qaScores = (total: number) => {
  // distribute across rubric weights 15/20/15/10/15/10/10/5
  const weights = [15, 20, 15, 10, 15, 10, 10, 5];
  const ids = ["creative_concept", "product_identity_fidelity", "art_direction", "typography_design",
    "technical_integrity", "narrative_timing_audio", "rights_factuality_accessibility", "deliverable_completeness"] as const;
  let left = total; const out: Record<string, number> = {};
  ids.forEach((id, i) => { const v = Math.min(weights[i]!, left); out[id] = v; left -= v; });
  return out;
};
const qaInput = (total: number) => ({
  producerId: "producer", evaluatorId: "independent", evaluatorVersion: "v2", confidence: 0.9,
  scores: qaScores(total),
  evidence: Object.fromEntries(Object.keys(qaScores(total)).map((k) => [k, "frame evidence"])),
  rightsEvidenceSha256: sha, provenanceRefs: ["ref"], artifactChecksums: [sha],
});

describe("image/video production enhanced", () => {
  it("Trinity Ad brand DNA canonical colors + asset validation", () => {
    expect(TRINITY_AD_BRAND_DNA.colors.burntOrange).toBe("#E86A17");
    expect(validateTrinityAdAsset({
      colorsUsed: ["#0A0A0A", "#F5EFE3", "#E86A17"], orangeShare: 0.04, keyword: "MAP",
      headline: "YOUR NEXT CUSTOMER\nWROTE AT MIDNIGHT.", cta: "Comment MAP",
      generatedText: false, fakeUi: false,
    })).toEqual([]);
    expect(validateTrinityAdAsset({
      colorsUsed: ["#FF00FF"], orangeShare: 0.4, keyword: "BUY",
      headline: "a b c d e f", cta: "buy now", generatedText: true, fakeUi: true,
    }).length).toBeGreaterThanOrEqual(5);
  });

  it("story-first + continuity + counts/claims QA", () => {
    expect(validateStoryPlan(story, ["midnight-reply"])).toEqual([]);
    expect(validateStoryPlan({ ...story, dmDeliveryTested: false })).toContain(
      "keyword->DM delivery not tested end-to-end; batch held");
    expect(validateStoryPlan(story, ["midnight-reply", "midnight-reply"]).length).toBeGreaterThan(0);
    expect(continuityFingerprint(bible)).toHaveLength(64);
    expect(validateContinuity(bible, [{ frameId: "S0", subjectIds: ["phone"], counts: { bubbles: 4 } }])).toEqual([]);
    expect(validateContinuity(bible, [{ frameId: "S1", subjectIds: ["phone"], counts: { bubbles: 7 } }])[0])
      .toContain("count drift");
    expect(validateCountsAndClaims({
      expectedCounts: { sheets: 10 }, observedCounts: { sheets: 9 },
      claims: [{ claim: "ten quotes", verified: false }],
      headlineExpected: "TEN QUOTES. ONE WINNER.", headlineObservedOcr: "TEN QUOTES ONE WINNER",
      ctaExpected: "Comment MAP", ctaObservedOcr: "Comment MAP",
    }).length).toBe(3);
  });

  it("typography compositing + prompt compilers carry locks and negatives", () => {
    const spec = buildTypographySpec({ format: "4:5", headline: "AUTOMATION REPLIES.\nYOU CLOSE.", keyword: "MAP" });
    expect(spec.generatedTextAllowed).toBe(false);
    expect(spec.cta).toBe("Comment MAP");
    const img = compileTrinityAdImagePrompt({
      story, subject: "phone", environment: "nightstand", composition: "macro left bubbles",
      camera: "85mm dolly", materials: "glass marble", transformation: "bubble dissolves to particles",
      lockedCounts: { bubbles: 4 }, format: "4:5", continuityFingerprint: continuityFingerprint(bible),
    });
    expect(img).toContain("exactly 4 bubbles");
    expect(img).toContain("render no text");
    const vid = compileSceneVideoPrompt({
      story, continuityFingerprint: continuityFingerprint(bible), lockedCounts: { bubbles: 4 },
      provider: "ltx_direct",
      scene: { id: "s1", startFrameId: "S0", endFrameId: "S1", durationSeconds: 2,
        subjectAction: "bubble dissolves", cameraPath: "slow dolly push with parallax",
        liquidParticlePath: "particles rise to eclipse", lightChange: "rim ignites", audioBeat: "soft chime" },
    });
    expect(vid).toContain("start frame S0 to end frame S1");
    expect(vid).toContain(">96");
  });

  it("reel plan S-chain, beats, poster hold", () => {
    const scene = (id: string, a: string, b: string) => ({
      id, startFrameId: a, endFrameId: b, durationSeconds: 2, subjectAction: "transforms",
      cameraPath: "arc dolly", liquidParticlePath: "thread to payoff", lightChange: "eclipse pulse",
      audioBeat: "impact",
    });
    const plan: ReelPlan = {
      story, totalSeconds: 10, posterHoldSeconds: 1, loopBridge: "particles fall back to phone glow",
      scenes: [scene("s1", "S0", "S1"), scene("s2", "S1", "S2"), scene("s3", "S2", "S3"),
        scene("s4", "S3", "S4"), scene("s5", "S4", "S5")],
    };
    expect(validateReelPlan(plan)).toEqual([]);
    const broken = { ...plan, scenes: plan.scenes.map((s, i) => i === 2 ? { ...s, startFrameId: "SX" } : s) };
    expect(validateReelPlan(broken).join()).toContain("S-chain");
  });

  it("provider routing unknown cost fails closed; estimate + generation gates", () => {
    expect(() => routeAndEstimate({
      kind: "image", units: 3, spentTodayCents: 0, flagship: true,
      options: [{ provider: "mystery", kind: "image", unitCostCents: null, qualityTier: "flagship", configured: true }],
    })).toThrow(/unknown cost/);
    const est = routeAndEstimate({
      kind: "image", units: 3, spentTodayCents: 0, flagship: true,
      options: [
        { provider: "cheap-std", kind: "image", unitCostCents: 2, qualityTier: "standard", configured: true },
        { provider: "flagship-img", kind: "image", unitCostCents: 8, qualityTier: "flagship", configured: true },
      ],
    });
    expect(est.provider).toBe("flagship-img");
    expect(est.totalCents).toBe(24);
    expect(est.testFirstCents).toBe(8);
    const base = { estimate: est, ownerApprovedEstimate: true, voiceLocked: true, needsVoice: false,
      isBatch: false, retriesUsed: 0, formatStopLifted: true };
    expect(() => assertGenerationGate(base)).not.toThrow();
    expect(() => assertGenerationGate({ ...base, isBatch: true, testAssetScore: 96 })).toThrow(/>96/);
    expect(() => assertGenerationGate({ ...base, isBatch: true, testAssetScore: 97 })).not.toThrow();
    expect(() => assertGenerationGate({ ...base, retriesUsed: 3 })).toThrow(/redesign on paper/);
    expect(() => assertGenerationGate({ ...base, ownerApprovedEstimate: false })).toThrow(/not owner-approved/);
  });

  it("flagship QA: 96 fails, 97 passes only with counts/claims/brand clean", () => {
    const clean = {
      countsAndClaims: {
        expectedCounts: { bubbles: 4 }, observedCounts: { bubbles: 4 },
        claims: [{ claim: "free map", evidenceRef: "registry", verified: true }],
        headlineExpected: "YOUR NEXT CUSTOMER WROTE AT MIDNIGHT.",
        headlineObservedOcr: "YOUR NEXT CUSTOMER WROTE AT MIDNIGHT.",
        ctaExpected: "Comment MAP", ctaObservedOcr: "Comment MAP",
      },
      brandAsset: {
        colorsUsed: ["#0A0A0A", "#F5EFE3", "#E86A17"], orangeShare: 0.04, keyword: "MAP",
        headline: "YOUR NEXT CUSTOMER\nWROTE AT MIDNIGHT.", cta: "Comment MAP",
        generatedText: false, fakeUi: false,
      },
    };
    expect(evaluateFlagshipQa({ qa: qaInput(96) as never, ...clean }).passedFlagship).toBe(false);
    expect(evaluateFlagshipQa({ qa: qaInput(97) as never, ...clean }).passedFlagship).toBe(true);
    const drift = { ...clean, countsAndClaims: { ...clean.countsAndClaims, observedCounts: { bubbles: 7 } } };
    expect(evaluateFlagshipQa({ qa: qaInput(99) as never, ...drift }).passedFlagship).toBe(false);
  });
});
