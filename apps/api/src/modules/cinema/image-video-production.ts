/**
 * Image + video production enhancement (2026-12-25, Dani refs).
 *
 * Story-first (social_publishing_story_first): story locked before pixels,
 * unique hero per post, start/end frame per beat, voice locked + estimate
 * shown + ONE test asset scored before batch, retry cap then redesign on
 * paper. Reel technique from Dani's references (technique only, no IP):
 * ordinary object -> macro material discovery -> impossible causal
 * transformation -> liquid/particle path -> eclipse/rim resolve -> bold
 * Trinity Ad poster typography -> one keyword CTA. Typography is composited
 * in edit, never trusted to generation. Flagship gate is Dani's >96
 * (score must exceed 96, zero critical defects, independent evaluator).
 * Nothing here publishes, spends, or generates: it plans, compiles prompts,
 * estimates, routes, and QA-gates. Generation stays behind exact-batch
 * owner approval and the $5/day prepaid cap.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { evaluateCreativeQa, type CreativeQaInput, type CreativeQaReport } from "./creative-qa.js";

export const IMAGE_VIDEO_PRODUCTION_VERSION = "image-video-production-v2-20261225";
export const VALIDATION_MIN_SCORE = 92;
/** Dani flagship law: strictly above 96. 96 itself fails. */
export const FLAGSHIP_EXCLUSIVE_MIN = 96;
export const DAILY_SPEND_CAP_CENTS = 500;
export const MAX_RETRIES_PER_ASSET = 2;

/* ---------------- Trinity Ad brand DNA (Dani refs, canonical colors) ---- */

export const TRINITY_AD_BRAND_DNA = {
  brandId: "trinity-ad",
  version: 2,
  colors: {
    obsidian: "#0A0A0A",
    charcoal: "#1A1714",
    ivory: "#F5EFE3",
    burntOrange: "#E86A17",
    champagneGold: "#C9A24B",
  },
  /** Orange concentrates in eclipse/rim/triquetra/one payoff word. */
  orangeMaxShare: 0.05,
  stage: "black marble / wet obsidian / charcoal stone, ivory material hero",
  lighting:
    "orange eclipse ring behind hero + one-edge rim light, opposite side falls to obsidian shadow; glow pulses once on payoff, never constant neon; no sepia/amber wash",
  typography: {
    lockup: "orange triquetra + TRINITY AD ivory, top, small",
    headline: "huge condensed bold sans, 2-5 words/line, max 2 lines, ivory line then orange-gradient payoff line",
    subline: "one short proof line, spaced ivory caps",
    cta: "one keyword pill only (Comment MAP, or studio-only Comment ICON)",
    compositing: "deterministic edit layer with exact spelling; generated text is a critical defect",
  },
  motion:
    "motion in frame 1; one hero object/world; causal transformation; real camera travel (dolly/arc/track/pedestal) with foreground parallax, never zooming a still",
  liquidParticles:
    "liquid/particles must reveal, connect, dissolve or assemble, travel toward payoff, then clear for readable type",
  prohibited: [
    "generic glowing AI brain", "generic robot", "cheap stock", "sepia wash",
    "placeholder blank UI", "fake engagement UI/metrics", "third-party logos/brands",
    "generated pseudo-text", "repeated hero/crop across posts", "talking-head-only character",
    "melted/duplicated products or limbs", "count drift during transformation",
  ],
  keywordLaw: { MAP: "lead magnet only", ICON: "studio only", PETWISE_ROUTINE: "PETWISE account only" },
} as const;

export function validateTrinityAdAsset(asset: {
  colorsUsed: string[]; orangeShare: number; keyword?: string;
  headline: string; cta: string; generatedText: boolean; fakeUi: boolean;
}): string[] {
  const v: string[] = [];
  const palette = new Set(Object.values(TRINITY_AD_BRAND_DNA.colors).map((c) => c.toUpperCase()));
  for (const c of asset.colorsUsed) {
    if (!palette.has(c.toUpperCase())) v.push(`off-palette color ${c} (canonical Trinity Ad palette only)`);
  }
  if (asset.orangeShare > TRINITY_AD_BRAND_DNA.orangeMaxShare)
    v.push(`orange share ${asset.orangeShare} exceeds 5% concentration law`);
  if (asset.keyword && !["MAP", "ICON"].includes(asset.keyword))
    v.push(`keyword ${asset.keyword} violates one-keyword law`);
  if (asset.keyword && !asset.cta.toUpperCase().includes(asset.keyword))
    v.push("CTA does not carry the single keyword");
  if (asset.generatedText) v.push("generated text present; typography must be composited in edit");
  if (asset.fakeUi) v.push("fake engagement UI/metrics prohibited");
  const lines = asset.headline.split("\n").filter(Boolean);
  if (lines.length > 2) v.push("headline exceeds 2 lines");
  for (const l of lines) if (l.trim().split(/\s+/).length > 5) v.push(`headline line over 5 words: ${l}`);
  return v;
}

/* ---------------- Story-first plan -------------------------------------- */

export interface StoryPlan {
  id: string; hookFirstSecond: string; shown: string; subject: string;
  turn: string; proofOrPunchline: string; ask: string; keyword: "MAP" | "ICON";
  language: "en" | "es"; heroConcept: string; saveOrShareAsset: string;
  dmDeliveryTested: boolean;
}

export function validateStoryPlan(plan: StoryPlan, batchHeroConcepts: string[] = []): string[] {
  const v: string[] = [];
  for (const [k, val] of Object.entries(plan)) {
    if (typeof val === "string" && !val.trim()) v.push(`story plan missing ${k} (story before pixels)`);
  }
  if (batchHeroConcepts.filter((h) => h === plan.heroConcept).length > 1)
    v.push("repeated hero concept in batch is a critical defect; unique hero per post");
  if (!plan.saveOrShareAsset.trim()) v.push("no save-worthy asset or share-worthy tension; redesign");
  if (!plan.dmDeliveryTested) v.push("keyword->DM delivery not tested end-to-end; batch held");
  if (plan.language === "es" && plan.keyword === "ICON") v.push("language/keyword lane mismatch");
  return v;
}

/* ---------------- Continuity bible -------------------------------------- */

export interface ContinuitySubject {
  id: string; kind: "character" | "product" | "object";
  designLock: string; wardrobeOrMaterials: string; proportions: string;
  voiceId?: string;
}
export interface ContinuityBible {
  subjects: ContinuitySubject[];
  environmentLock: string; lightingLock: string;
  /** Exact countable elements that must never drift, e.g. {bubbles:4, sheets:10}. */
  lockedCounts: Record<string, number>;
}

export function continuityFingerprint(bible: ContinuityBible): string {
  return createHash("sha256").update(JSON.stringify(bible)).digest("hex");
}

export function validateContinuity(
  bible: ContinuityBible,
  frames: Array<{ frameId: string; subjectIds: string[]; counts: Record<string, number> }>,
): string[] {
  const v: string[] = [];
  const known = new Set(bible.subjects.map((s) => s.id));
  for (const s of bible.subjects) {
    if (s.kind === "character" && !s.voiceId) v.push(`character ${s.id} has no locked voice`);
  }
  for (const f of frames) {
    for (const id of f.subjectIds) if (!known.has(id)) v.push(`${f.frameId}: unknown subject ${id}`);
    for (const [k, expected] of Object.entries(bible.lockedCounts)) {
      if (f.counts[k] !== expected)
        v.push(`${f.frameId}: count ${k}=${f.counts[k] ?? "missing"} != locked ${expected} (count drift critical)`);
    }
  }
  return v;
}

/* ---------------- Count / claim QA -------------------------------------- */

export interface ClaimCheck { claim: string; evidenceRef?: string | undefined; verified: boolean }

export function validateCountsAndClaims(input: {
  expectedCounts: Record<string, number>;
  observedCounts: Record<string, number>;
  claims: ClaimCheck[];
  headlineExpected: string; headlineObservedOcr: string;
  ctaExpected: string; ctaObservedOcr: string;
}): string[] {
  const v: string[] = [];
  for (const [k, expected] of Object.entries(input.expectedCounts)) {
    if (input.observedCounts[k] !== expected)
      v.push(`count mismatch ${k}: observed ${input.observedCounts[k] ?? "missing"} != expected ${expected}`);
  }
  for (const c of input.claims) {
    if (!c.verified || !c.evidenceRef) v.push(`unverified claim without evidence: ${c.claim}`);
  }
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
  if (norm(input.headlineObservedOcr) !== norm(input.headlineExpected))
    v.push("headline OCR does not match exact composited headline");
  if (norm(input.ctaObservedOcr) !== norm(input.ctaExpected))
    v.push("CTA OCR does not match exact keyword CTA");
  return v;
}

/* ---------------- Typography compositing spec --------------------------- */

export interface TypographySpec {
  format: "4:5" | "9:16" | "1:1";
  lockup: string; headlineLines: string[]; payoffLineIndex: number;
  subline?: string; cta: string; safeZonePct: number; generatedTextAllowed: false;
}

export function buildTypographySpec(input: {
  format: TypographySpec["format"]; headline: string; subline?: string; keyword: "MAP" | "ICON";
}): TypographySpec {
  const lines = input.headline.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0 || lines.length > 2) throw new Error("headline must be 1-2 lines");
  return {
    format: input.format,
    lockup: "triquetra + TRINITY AD (top, ivory, small)",
    headlineLines: lines,
    payoffLineIndex: lines.length - 1,
    ...(input.subline ? { subline: input.subline } : {}),
    cta: `Comment ${input.keyword}`,
    safeZonePct: input.format === "9:16" ? 12 : 6,
    generatedTextAllowed: false,
  };
}

/* ---------------- Prompt compilers -------------------------------------- */

const NEGATIVE =
  "Negative: sepia/amber wash, placeholder blank UI, generated text/letters/numbers, fake engagement UI, third-party logos, melted or duplicated objects, count drift, distorted anatomy, generic AI clichés, cheap stock, clutter, watermark.";

export interface ImagePromptInput {
  story: StoryPlan; subject: string; environment: string; composition: string;
  camera: string; materials: string; transformation: string;
  lockedCounts: Record<string, number>; format: "4:5" | "9:16" | "1:1";
  continuityFingerprint: string;
}

export function compileTrinityAdImagePrompt(i: ImagePromptInput): string {
  const counts = Object.entries(i.lockedCounts).map(([k, n]) => `exactly ${n} ${k}`).join(", ");
  return [
    `Original Trinity Ad campaign still, ${i.format}, story: ${i.story.hookFirstSecond} -> ${i.story.turn} -> ${i.story.proofOrPunchline}.`,
    `Hero: ${i.subject}. Environment: ${i.environment} on ${TRINITY_AD_BRAND_DNA.stage}.`,
    `Composition: ${i.composition}; hero fills frame, dark headline zone reserved top, CTA zone bottom, no dead void.`,
    `Camera: ${i.camera}, macro material proof, foreground parallax occluder. Materials: ${i.materials}.`,
    `Transformation cue: ${i.transformation}; liquid/particles travel toward payoff then clear.`,
    `Palette: obsidian #0A0A0A + charcoal #1A1714 + ivory #F5EFE3 dominate; burnt orange #E86A17 <=5% in eclipse/rim/triquetra zone only; champagne gold #C9A24B micro-accent.`,
    `Lighting: ${TRINITY_AD_BRAND_DNA.lighting}.`,
    counts ? `Locked counts (critical): ${counts}.` : "No countable claim elements.",
    `Continuity fingerprint ${i.continuityFingerprint.slice(0, 12)}: same subject design/materials/proportions as locked bible.`,
    "Typography/logo/CTA composited in edit afterwards; leave clean zones, render no text.",
    NEGATIVE,
  ].join("\n");
}

export interface SceneSpec {
  id: string; startFrameId: string; endFrameId: string; durationSeconds: number;
  subjectAction: string; cameraPath: string; liquidParticlePath: string;
  lightChange: string; audioBeat: string; dialogueBeat?: string | undefined;
}

export function compileSceneVideoPrompt(input: {
  story: StoryPlan; scene: SceneSpec; continuityFingerprint: string;
  lockedCounts: Record<string, number>; provider: "ltx_direct" | "chatgpt_image_to_video" | "other";
}): string {
  const s = input.scene;
  const counts = Object.entries(input.lockedCounts).map(([k, n]) => `exactly ${n} ${k}`).join(", ");
  return [
    `Trinity Ad reel scene ${s.id} (${input.provider}), 9:16 1080x1920, ${s.durationSeconds}s, animate start frame ${s.startFrameId} to end frame ${s.endFrameId} only.`,
    `Story beat: ${input.story.turn}. Subject action (causal, not talking-only): ${s.subjectAction}.`,
    `Camera: ${s.cameraPath} — real travel through depth with parallax, never digital zoom on a still.`,
    `Liquid/particles: ${s.liquidParticlePath}. Light: ${s.lightChange}; eclipse pulse once on payoff.`,
    s.dialogueBeat ? `Dialogue beat: ${s.dialogueBeat} (locked voice, lip/gesture/expression synced).` : "No dialogue; physical sound beat carries it.",
    `Audio: ${s.audioBeat}; story legible muted.`,
    counts ? `Locked counts throughout (critical): ${counts}.` : "",
    `Continuity fingerprint ${input.continuityFingerprint.slice(0, 12)}: identity, wardrobe/materials, geometry, environment unchanged between frames.`,
    "Typography composited in edit; render no text. End frame clean poster-ready, particles settled.",
    NEGATIVE + " Avoid morphing, flicker, identity change, unstable background, arbitrary camera motion.",
    "GATE: generate only after start/end stills score >96 independently, estimate approved, one test clip scored first.",
  ].filter(Boolean).join("\n");
}

/* ---------------- Scene plan (reel technique) --------------------------- */

export interface ReelPlan {
  story: StoryPlan; totalSeconds: number; scenes: SceneSpec[];
  posterHoldSeconds: number; loopBridge: string;
}

export function validateReelPlan(plan: ReelPlan): string[] {
  const v: string[] = [...validateStoryPlan(plan.story)];
  if (plan.totalSeconds < 5 || plan.totalSeconds > 15)
    v.push("normal reel must be 5-15s (8-12 default); longer needs mini-film justification");
  const sum = plan.scenes.reduce((a, s) => a + s.durationSeconds, 0);
  if (Math.abs(sum - plan.totalSeconds) > 0.01) v.push(`scene durations sum ${sum} != total ${plan.totalSeconds}`);
  plan.scenes.forEach((s, idx) => {
    if (s.durationSeconds > 3) v.push(`${s.id}: beat over 3s without new information`);
    if (idx > 0 && plan.scenes[idx - 1]!.endFrameId !== s.startFrameId)
      v.push(`${s.id}: start frame must equal previous scene end frame (S-chain continuity)`);
    if (!s.cameraPath.trim() || /zoom/i.test(s.cameraPath) && !/dolly|arc|track|pedestal|push/i.test(s.cameraPath))
      v.push(`${s.id}: camera must travel (dolly/arc/track/pedestal), not zoom a still`);
  });
  if (plan.posterHoldSeconds < 0.8 || plan.posterHoldSeconds > 1.2)
    v.push("poster resolve hold must be 0.8-1.2s");
  if (!plan.loopBridge.trim()) v.push("loop bridge missing (final glow/particle direction rhymes with frame 1)");
  return v;
}

/* ---------------- Provider routing + cost estimate ---------------------- */

export interface ProviderOption {
  provider: string; kind: "image" | "video" | "voice";
  /** null = unknown cost; unknown is never zero and fails closed. */
  unitCostCents: number | null; qualityTier: "flagship" | "standard";
  configured: boolean;
}

export interface ProductionEstimate {
  provider: string; units: number; unitCostCents: number; totalCents: number;
  testFirstCents: number; withinDailyCap: boolean; requiresOwnerApproval: true;
}

export function routeAndEstimate(input: {
  kind: ProviderOption["kind"]; units: number; options: ProviderOption[];
  spentTodayCents: number; flagship: boolean;
}): ProductionEstimate {
  const eligible = input.options.filter(
    (o) => o.kind === input.kind && o.configured && o.unitCostCents !== null &&
      (!input.flagship || o.qualityTier === "flagship"),
  );
  if (eligible.length === 0)
    throw new Error(`no configured ${input.kind} provider with known cost${input.flagship ? " at flagship tier" : ""}; fail closed, unknown cost is never zero`);
  const best = [...eligible].sort((a, b) => a.unitCostCents! - b.unitCostCents!)[0]!;
  const total = best.unitCostCents! * input.units;
  return {
    provider: best.provider, units: input.units, unitCostCents: best.unitCostCents!,
    totalCents: total, testFirstCents: best.unitCostCents!,
    withinDailyCap: input.spentTodayCents + total <= DAILY_SPEND_CAP_CENTS,
    requiresOwnerApproval: true,
  };
}

export function assertGenerationGate(input: {
  estimate: ProductionEstimate; ownerApprovedEstimate: boolean;
  voiceLocked: boolean; needsVoice: boolean;
  testAssetScore?: number; isBatch: boolean; retriesUsed: number;
  stillsScore?: number; formatStopLifted: boolean;
}): void {
  if (!input.formatStopLifted) throw new Error("format stop active; produce approved formats only");
  if (!input.estimate.withinDailyCap) throw new Error("estimate exceeds $5/day prepaid cap");
  if (!input.ownerApprovedEstimate) throw new Error("estimate not owner-approved; no generation spend");
  if (input.needsVoice && !input.voiceLocked) throw new Error("voice not shortlisted/locked by owner");
  if (input.retriesUsed > MAX_RETRIES_PER_ASSET)
    throw new Error("retry cap exceeded; redesign on paper instead of generating again");
  if (input.isBatch && (input.testAssetScore === undefined || input.testAssetScore <= FLAGSHIP_EXCLUSIVE_MIN))
    throw new Error("one test asset must score >96 before batch release");
  if (input.stillsScore !== undefined && input.stillsScore <= FLAGSHIP_EXCLUSIVE_MIN)
    throw new Error("start/end stills must score >96 before video generation");
}

/* ---------------- Independent >96 flagship QA --------------------------- */

export interface FlagshipQaResult {
  report: CreativeQaReport; countClaimViolations: string[];
  brandViolations: string[]; passedFlagship: boolean; failReasons: string[];
}

export function evaluateFlagshipQa(input: {
  qa: CreativeQaInput;
  countsAndClaims: Parameters<typeof validateCountsAndClaims>[0];
  brandAsset: Parameters<typeof validateTrinityAdAsset>[0];
}): FlagshipQaResult {
  const report = evaluateCreativeQa({ ...input.qa, targetTier: "flagship" });
  const countClaimViolations = validateCountsAndClaims(input.countsAndClaims);
  const brandViolations = validateTrinityAdAsset(input.brandAsset);
  const failReasons = [...report.failReasons, ...countClaimViolations, ...brandViolations];
  if (report.totalScore <= FLAGSHIP_EXCLUSIVE_MIN)
    failReasons.push(`score ${report.totalScore}/100 not above flagship gate >96`);
  return {
    report, countClaimViolations, brandViolations,
    passedFlagship: failReasons.length === 0 && report.criticalDefects.length === 0,
    failReasons,
  };
}


/* Strict HTTP boundary for creative-production evaluation. */
const text = z.string().trim().min(1).max(2_000);
const countMap = z.record(z.string().trim().min(1).max(100),
  z.number().int().min(0).max(10_000));
export const StoryPlanSchema = z.object({
  id: text, hookFirstSecond: text, shown: text, subject: text, turn: text,
  proofOrPunchline: text, ask: text, keyword: z.enum(["MAP", "ICON"]),
  language: z.enum(["en", "es"]), heroConcept: text, saveOrShareAsset: text,
  dmDeliveryTested: z.boolean(),
}).strict();
export const SceneSpecSchema = z.object({
  id: text, startFrameId: text, endFrameId: text,
  durationSeconds: z.number().finite().positive().max(15),
  subjectAction: text, cameraPath: text, liquidParticlePath: text,
  lightChange: text, audioBeat: text, dialogueBeat: text.optional(),
}).strict();
export const CreativeProductionEvaluateBodySchema = z.object({
  business: text.optional(),
  story: StoryPlanSchema.optional(),
  reelPlan: z.object({
    story: StoryPlanSchema,
    totalSeconds: z.number().finite().positive().max(60),
    scenes: z.array(SceneSpecSchema).min(1).max(20),
    posterHoldSeconds: z.number().finite().min(0).max(5),
    loopBridge: text,
  }).strict().optional(),
  countsAndClaims: z.object({
    expectedCounts: countMap, observedCounts: countMap,
    claims: z.array(z.object({
      claim: text, evidenceRef: text.optional(), verified: z.boolean(),
    }).strict()).max(100),
    headlineExpected: text, headlineObservedOcr: z.string().max(2_000),
    ctaExpected: text, ctaObservedOcr: z.string().max(2_000),
  }).strict().optional(),
}).strict().refine((b) => Boolean(b.story || b.reelPlan || b.countsAndClaims), {
  message: "expected story, reelPlan, or countsAndClaims",
});
export type CreativeProductionEvaluateBody =
  z.infer<typeof CreativeProductionEvaluateBodySchema>;
