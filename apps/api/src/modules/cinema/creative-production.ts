/**
 * Trinity autonomous creative production — native extension of Creative Studio.
 * Brand DNA validator, editorial franchises, campaign brief/concepts,
 * image/video prompt compilers, deterministic carousel spec, durable
 * workflow states, autonomy policy. Review mode default; video paused
 * until stills wow + owner lift; publish/spend exact-batch only.
 */
import { validateBrandUsage, TRINITY_BRAND_PROFILE, type BrandProfile } from "./brand-tokens.js";

export const QUALITY_VALIDATION_MIN = 92;
export const QUALITY_FLAGSHIP_MIN = 97; // Dani flagship law: strictly above 96
export const ORANGE_MAX_SHARE = 0.05;

export interface BrandDna extends BrandProfile {
  version: number; mission: string; positioning: string; voice: string;
  audiences: string[]; prohibitedVisual: string[]; prohibitedMessaging: string[];
  approvedCtas: string[]; orangeMaxShare?: number; allowedKeywords?: string[]; motion: string; sound: string; lighting: string;
}
export const TRINITY_BRAND_DNA: BrandDna = {
  ...TRINITY_BRAND_PROFILE, version: 1,
  mission: "Ordinary is expensive — cinematic AI creative + automation small businesses can pay for.",
  positioning: "Premium AI creative studio wired to replies, follow-up and checkout.",
  voice: "Intelligent, sophisticated, clear, forward-thinking; no generic AI marketing.",
  audiences: ["founders", "small-business owners", "creators", "service firms"],
  prohibitedVisual: ["generic glowing AI brain", "random neon gradient", "generic robot", "cheap stock", "gibberish text", "third-party marks"],
  prohibitedMessaging: ["fake metrics", "invented clients", "income guarantees", "fake scarcity"],
  orangeMaxShare: ORANGE_MAX_SHARE, allowedKeywords: ["MAP", "ICON"],
  approvedCtas: ["Comment MAP for the free AI Automation Map", "Comment ICON for the studio spec"],
  motion: "Intentional camera, physically believable, start/end frame per beat.",
  sound: "Cinematic soundscape, intentional silence, licensed/original only.",
  lighting: "Orange rim/eclipse edge light, deep blacks, controlled contrast.",
};

export function validateBrandDnaAsset(dna: BrandDna, asset: {
  colorsUsed: string[]; fontsUsed: string[]; orangeShare: number;
  keyword?: string; text: string; aiDisclosed: boolean;
}): string[] {
  const v = validateBrandUsage(dna, asset).map((x) => x.detail);
  if (dna.orangeMaxShare !== undefined && asset.orangeShare > dna.orangeMaxShare) v.push(`orange share ${asset.orangeShare} exceeds brand limit ${dna.orangeMaxShare}`);
  if (asset.keyword && dna.allowedKeywords && !dna.allowedKeywords.includes(asset.keyword)) v.push(`keyword ${asset.keyword} violates brand keyword policy`);
  if (!asset.aiDisclosed) v.push("AI disclosure missing");
  for (const p of dna.prohibitedMessaging) if (asset.text.toLowerCase().includes(p)) v.push(`prohibited messaging: ${p}`);
  return v;
}

export const FRANCHISES = ["TRINITY_FUTURES", "INTELLIGENCE_BRIEFING", "AI_WORKFORCE",
  "CREATIVE_INTELLIGENCE", "TRINITY_METHOD", "TRINITY_ORIGINALS", "TRINITY_SOLUTIONS"] as const;
export type Franchise = (typeof FRANCHISES)[number];

export interface CampaignBrief {
  id: string; businessId: string; franchise: Franchise; objective: string; audience: string;
  insight: string; message: string; concept: string; emotion: string; action: string;
  metaphor: string; narrative: string; channels: string[]; formats: string[];
  brandDnaVersion: number; budgetCents: number; metrics: string[]; approvals: string[];
}
export interface ConceptScore { name: string; originality: number; brand: number; strategy: number; emotion: number; visual: number; feasibility: number }
export function selectConcept(concepts: ConceptScore[]): ConceptScore {
  if (concepts.length < 3) throw new Error("major campaign requires at least 3 genuinely different concepts");
  const total = (c: ConceptScore) => c.originality + c.brand + c.strategy + c.emotion + c.visual + c.feasibility;
  return [...concepts].sort((a, b) => total(b) - total(a))[0]!;
}

export function compileImagePrompt(b: CampaignBrief, v: {
  subject: string; environment: string; composition: string; camera: string;
  lighting: string; materials: string; palette: string; tone: string; format: string;
}, dna: BrandDna = TRINITY_BRAND_DNA): string {
  return [
    `Create an original, exceptionally art-directed visual for ${dna.brandId}. Positioning: ${dna.positioning}.`,
    `Strategic idea: ${b.message}. Concept: ${b.concept}. Metaphor: ${b.metaphor}.`,
    `Subject: ${v.subject}. Environment: ${v.environment}. Composition: ${v.composition} with purposeful negative space and typography safe area.`,
    `Camera: ${v.camera}. Lighting: ${v.lighting}. Materials: ${v.materials}. Palette: ${v.palette}. Tone: ${v.tone}. Format: ${v.format}.`,
    `Approved palette: ${dna.colors.join(", ")}; lighting: ${dna.lighting}; prohibited visuals: ${dna.prohibitedVisual.join("; ")}.`,
    ...(dna.orangeMaxShare === undefined ? [] : [`Orange accent must not exceed ${dna.orangeMaxShare * 100}% of the composition.`]),
    "Believable materials, realistic depth, balanced contrast, distinctive metaphor, premium editorial hierarchy; commissioned international campaign, not generic AI image.",
    "Negative: distorted anatomy, inconsistent geometry, illegible/generated text, generic AI clichés, cheap effects, wrong logos, watermarks, clutter, duplicated objects. Typography/logo added as controlled post layer.",
  ].join("\n");
}

export interface ShotSpec {
  id: string; durationSeconds: number; subject: string; action: string; environment: string;
  camera: string; lens: string; lighting: string; startFrame: string; endFrame: string; transition: string;
}
export function compileVideoPrompt(b: CampaignBrief, s: ShotSpec, provider: "ltx_direct" | "chatgpt_image_to_video" | "other" | "comfyui_local", dna: BrandDna = TRINITY_BRAND_DNA): string {
  if (s.durationSeconds < 1 || s.durationSeconds > 20) throw new Error("shot duration must be 1–20s");
  return [
    `Cinematic sequence for ${dna.brandId} (${b.franchise}), provider ${provider}: maintain subject identity, environment, materials, lighting, geometry, continuity.`,
    `Shot ${s.id}, ${s.durationSeconds}s. Subject: ${s.subject}. Action: ${s.action}. Environment: ${s.environment}.`,
    `Camera: ${s.camera}, lens ${s.lens}. Lighting: ${s.lighting}. Start frame: ${s.startFrame}. End frame: ${s.endFrame}. Transition: ${s.transition}.`,
    "Intentional movement, physically believable motion, controlled pacing, cinematic depth, 9:16 1080×1920 safe typography.",
    "Avoid morphing, flicker, identity change, unstable background, arbitrary camera motion, generated text.",
    "GATE: video paused until stills >96 flagship wow and owner lifts stop; estimate + exact batch tap before generation.",
  ].join("\n");
}

export const CAROUSEL_LAYOUTS = ["hero_statement", "editorial_image", "research_briefing", "data_viz",
  "comparison", "timeline", "process", "visual_essay", "case_study", "framework", "full_image", "manifesto"] as const;
export interface CarouselSlide { layout: (typeof CAROUSEL_LAYOUTS)[number]; headline: string; body: string }
export function validateCarousel(slides: CarouselSlide[]): string[] {
  const errs: string[] = [];
  if (slides.length < 6 || slides.length > 10) errs.push("carousel must be 6–10 slides, no filler");
  if (new Set(slides.map((s) => s.layout)).size < Math.min(4, slides.length)) errs.push("layout variety required");
  for (const [i, s] of slides.entries()) {
    if (s.headline.length > 90) errs.push(`slide ${i + 1} headline overflow risk`);
    if (s.body.length > 420) errs.push(`slide ${i + 1} body overflow risk`);
  }
  return errs; // render deterministic 1080×1350, editable source retained
}

export const PRODUCTION_STATES = ["DISCOVERED", "RESEARCHED", "BRIEFED", "CONCEPT_SELECTED", "SCRIPTED",
  "STORYBOARDED", "GENERATING", "EDITING", "QUALITY_REVIEW", "APPROVAL_PENDING", "APPROVED", "SCHEDULED",
  "PUBLISHING", "PUBLISHED", "VERIFIED", "MEASURING", "LEARNING", "BLOCKED", "FAILED", "RETRY_PENDING",
  "REVISION_REQUESTED", "CANCELLED", "REJECTED", "ARCHIVED"] as const;
export type ProductionState = (typeof PRODUCTION_STATES)[number];

export function assertTransition(from: ProductionState, to: ProductionState, ctx: {
  qualityScore?: number; flagship?: boolean; ownerApprovedExactBatch?: boolean; emergencyPaused?: boolean;
}): void {
  if (ctx.emergencyPaused && !["BLOCKED", "CANCELLED", "ARCHIVED"].includes(to)) throw new Error("emergency pause active");
  if (to === "APPROVED" && (ctx.qualityScore ?? 0) < (ctx.flagship ? QUALITY_FLAGSHIP_MIN : QUALITY_VALIDATION_MIN))
    throw new Error("quality below 92 validation / >96 flagship gate");
  if (["SCHEDULED", "PUBLISHING"].includes(to) && !ctx.ownerApprovedExactBatch)
    throw new Error("exact-batch owner approval required before schedule/publish (review mode)");
  const idx = (s: ProductionState) => PRODUCTION_STATES.indexOf(s);
  if (idx(to) < idx(from) && !["BLOCKED", "FAILED", "RETRY_PENDING", "REVISION_REQUESTED", "CANCELLED", "REJECTED", "ARCHIVED"].includes(to))
    throw new Error(`invalid backward transition ${from} -> ${to}`);
}
