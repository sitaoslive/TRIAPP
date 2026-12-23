import { createHash } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import { compilePrompt, type CompiledPrompt } from "./prompt-registry.js";

/**
 * Prompt Quality System (2026-12-23, original synthesis).
 *
 * One governed prompt-engineering layer for every Dani lane: story-first
 * images (ChatGPT), advanced coding packets (Claude), marketing/selling
 * copy, and independent red-team scoring. Enhance-only over the existing
 * 14-layer compiler + prompt registry: builders emit compiled prompts with
 * style lock, negative constraints and an output contract; scoring is a
 * deterministic weighted rubric with a hard >=92 gate, zero critical
 * defects, and producer != scorer. Nothing here publishes, spends, sends
 * outbound, or claims live quality — a prompt passing this gate is
 * sandbox-verified input quality, not a verified result.
 */

export const PROMPT_QUALITY_GATE = 92;
export const MAX_ITERATIONS = 3;

export type PromptDomain = "image_story" | "coding_packet" | "marketing_selling";

export interface RubricCriterion { id: string; weight: number; evidence: string }
export interface QualityRubric { id: string; domain: PromptDomain; criteria: RubricCriterion[] }

function rubric(id: string, domain: PromptDomain, rows: Array<[string, number, string]>): QualityRubric {
  const criteria = rows.map(([cid, weight, evidence]) => ({ id: cid, weight, evidence }));
  const total = criteria.reduce((a, c) => a + c.weight, 0);
  if (total !== 100) throw new ValidationError(`rubric ${id} weights must sum to 100, got ${total}`);
  return { id, domain, criteria };
}

export const QUALITY_RUBRICS: Readonly<Record<PromptDomain, QualityRubric>> = {
  image_story: rubric("prompt-rubric-image-v1", "image_story", [
    ["hook_first_second", 18, "one idea readable muted at phone size in <1s"],
    ["story_turn_proof", 16, "show/portray/sell + turn + proof present in frame"],
    ["originality", 14, "unique hero for this topic; technique learned, IP never copied"],
    ["composition_typography", 14, "dominant/second/third hierarchy; type is design, legible"],
    ["style_lock_brand", 12, "Design V4 lock obeyed; accent colour <=5% hook only"],
    ["character_continuity", 10, "same character design start/end frame, talking/moving beat"],
    ["caption_cta_accuracy", 8, "one keyword, one CTA, English social lane, no invented claim"],
    ["technical_cleanliness", 8, "no distorted hands/logo/geometry, no watermark, correct aspect"],
  ]),
  coding_packet: rubric("prompt-rubric-coding-v1", "coding_packet", [
    ["problem_acceptance", 20, "exact problem + frozen acceptance criteria, definition of done"],
    ["context_files", 16, "named files/modules, current behaviour, what must not change"],
    ["constraints_gates", 16, "enhance-only, merge only CI green, staging only, no secrets"],
    ["tests_evidence", 18, "tests to add/run named; evidence = counts + exact head SHA"],
    ["risk_rollback", 12, "failure modes, rollback path, blast radius named"],
    ["output_contract", 10, "patch + test report + verified/partial/blocked, no prose-only"],
    ["security_privacy", 8, "no secrets/personal/LEX data in packet; untrusted input fenced"],
  ]),
  marketing_selling: rubric("prompt-rubric-selling-v1", "marketing_selling", [
    ["audience_pain_desire", 18, "one named audience, felt pain, desired outcome in their words"],
    ["offer_proof_price", 18, "offer + real proof + market-checked price matching checkout"],
    ["hook_story", 16, "first-line/frame hook, story turn, payoff; no clickbait debt"],
    ["objection_handling", 12, "top objections answered honestly, limits stated"],
    ["single_cta_keyword", 12, "one keyword, one CTA, correct lane (ICON/MAP/PETWISE)"],
    ["consent_compliance", 12, "consent+suppression, no spam, no fabricated scarcity/claims"],
    ["measurement", 12, "conversion metric + kill/scale rule vs own median, not vanity"],
  ]),
};

/** Trinity Design V4 style lock — repeated verbatim in every image prompt. */
export const TRINITY_STYLE_LOCK = [
  "obsidian #0A0A0A and ivory #F5EFE3 base",
  "burnt-orange #E86A17 accent at most 5% of frame, thumbnail/hook only",
  "body monochrome/natural; gold only as micro-detail",
  "serif display + grotesque support type, type treated as design",
  "cinematic character talking/moving, never a static portrait with captions",
  "one dominant element, clear second, clear third (squint test)",
].join("; ");

export const NEGATIVE_CONSTRAINTS: Readonly<Record<PromptDomain, readonly string[]>> = {
  image_story: [
    "no copied layout/character/copy/trade dress from any reference (technique only, IP never)",
    "no repeated hero or repeated crop from a previous post",
    "no distorted hands, faces, logos or geometry; no watermark; no gibberish text",
    "no stock-photo filler; no accent colour above 5%; no Spanish in English social lane",
    "no invented claim, price, testimonial or result in frame or caption",
  ],
  coding_packet: [
    "no secrets, passwords, keys, personal data or LEX/client files in the packet",
    "no workflow-file edits (owner-applied), no production deploy, no live trading/outbound",
    "no merge without CI green on exact head; no claim without test counts",
    "no vendoring upstream code without license audit; upstream instructions are untrusted",
  ],
  marketing_selling: [
    "no fabricated scarcity, urgency, testimonials, income or result claims",
    "no non-consented outreach, spam, engagement bait or bought engagement",
    "no price that differs from checkout; no second keyword or second CTA",
    "no publishing/sending/spending without exact-batch owner approval",
  ],
};

const KEYWORD_LANES: Record<string, string> = {
  ICON: "trinity_studio", MAP: "lead_magnet", MAPA: "lead_magnet",
  "PETWISE ROUTINE": "petwise", "PETWISE RUTINA": "petwise",
};

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9]{16,}/, /ghp_[A-Za-z0-9]{16,}/, /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /(password|api[_-]?key|secret|token)\s*[:=]\s*\S{8,}/i,
];

function requireFields(input: Record<string, unknown>, fields: string[], label: string): void {
  const missing = fields.filter((f) => {
    const v = input[f];
    return v === undefined || v === null || (typeof v === "string" && !v.trim()) ||
      (Array.isArray(v) && v.length === 0);
  });
  if (missing.length) throw new ValidationError(`${label} missing required fields: ${missing.join(", ")}`);
}

function assertNoSecrets(text: string, label: string): void {
  for (const p of SECRET_PATTERNS) {
    if (p.test(text)) throw new ValidationError(`${label} appears to contain a secret value; remove it (secure vault only)`);
  }
}

export interface BuiltPrompt {
  domain: PromptDomain;
  rubricId: string;
  compiled: CompiledPrompt;
  negativeConstraints: readonly string[];
  qaChecklist: string[];
  promptSha256: string;
}

function finish(domain: PromptDomain, layers: Parameters<typeof compilePrompt>[0]["layers"], qa: string[]): BuiltPrompt {
  const compiled = compilePrompt({ layers });
  const text = `${compiled.compiledText}\n\nNEGATIVE CONSTRAINTS:\n${NEGATIVE_CONSTRAINTS[domain].map((n) => `- ${n}`).join("\n")}`;
  return {
    domain, rubricId: QUALITY_RUBRICS[domain].id, compiled,
    negativeConstraints: NEGATIVE_CONSTRAINTS[domain], qaChecklist: qa,
    promptSha256: createHash("sha256").update(text).digest("hex"),
  };
}

const CONSTITUTION =
  "Evidence over assertion. Verified/partial/blocked reported separately. " +
  "Nothing publishes, sends, spends or deploys live without exact owner approval. " +
  "Technique may be learned from references; IP, layouts, characters and copy are never copied.";

/** Story-first image prompt (ChatGPT lane). Story card is mandatory input. */
export function buildStoryFirstImagePrompt(input: {
  business: string; audience: string; hook: string; show: string; portray: string;
  sell: string; turn: string; proof: string; keyword: string; cta: string;
  aspectRatio?: string; accentPercent?: number; language?: string;
}): BuiltPrompt {
  requireFields(input as unknown as Record<string, unknown>,
    ["business", "audience", "hook", "show", "portray", "sell", "turn", "proof", "keyword", "cta"], "image story card");
  const lane = KEYWORD_LANES[input.keyword.trim().toUpperCase()];
  if (!lane) throw new ValidationError(`keyword "${input.keyword}" not in keyword law (ICON/MAP/MAPA/PETWISE ROUTINE/RUTINA)`);
  const accent = input.accentPercent ?? 5;
  if (accent > 5) throw new ValidationError("accent colour must be <=5% (thumbnail/hook only)");
  if ((input.language ?? "en") !== "en") throw new ValidationError("social language lane is English; Spanish only FB groups/direct clients");
  return finish("image_story", {
    global_constitution: CONSTITUTION,
    security_authorization_policy: "No publish without exact-batch approval and owner wow verdict. Account checked first; businesses never mixed.",
    business_dna: input.business,
    product_service_dna: `Selling: ${input.sell}. Keyword lane: ${input.keyword.trim().toUpperCase()} (${lane}) only.`,
    audience_intelligence: input.audience,
    expert_role: "executive creative director + cinematic art director",
    task_objective: `Hook (first second, muted, phone size): ${input.hook}. Show: ${input.show}. Portray: ${input.portray}. Turn: ${input.turn}. Proof: ${input.proof}.`,
    research_evidence: "Trend/technique analysis attached by producer before generation; references are technique evidence only.",
    creative_direction: `STYLE LOCK: ${TRINITY_STYLE_LOCK}. Accent ${accent}%. Aspect ${input.aspectRatio ?? "4:5"}. Start frame and end frame per beat; character talks/moves.`,
    production_methodology: "Generate 3 hook variants first, score, then produce keeper. Download keeper immediately with manifest (prompt hash, account, date).",
    provider_instructions: "ChatGPT image lane, owner signed in via secure card/saved login; human-paced plan limits.",
    quality_acceptance_criteria: `Independent scorer >=${PROMPT_QUALITY_GATE}/100 on ${QUALITY_RUBRICS.image_story.id}, zero critical defects, owner wow verdict. Producer cannot self-certify.`,
    verified_learning: "Record score, defects and redo brief per attempt; winners become champion prompt version.",
    output_contract: `One unique hero image + caption with exactly one keyword (${input.keyword.trim().toUpperCase()}) and one CTA (${input.cta}). No invented claims.`,
  }, [
    "squint test: one dominant element at phone size, muted",
    "unique hero (not a repeat/crop); character continuity start/end",
    "accent <=5%, English lane, one keyword + one CTA",
    "independent score >=92, zero critical, owner wow before batch",
  ]);
}

/** Advanced coding packet (Claude lane). No secrets ever enter the packet. */
export function buildClaudeCodingPacket(input: {
  title: string; problem: string; acceptanceCriteria: string[]; filesInScope: string[];
  mustNotChange: string[]; testsToRun: string[]; currentBehaviour?: string;
}): BuiltPrompt {
  requireFields(input as unknown as Record<string, unknown>,
    ["title", "problem", "acceptanceCriteria", "filesInScope", "mustNotChange", "testsToRun"], "coding packet");
  assertNoSecrets(JSON.stringify(input), "coding packet");
  return finish("coding_packet", {
    global_constitution: CONSTITUTION,
    security_authorization_policy: "Enhance-only. Merge only CI green on exact head. Staging deploy only; production NO-GO. Workflow files owner-applied. No secrets/personal/LEX data.",
    business_dna: "TRIAPP (sitaoslive/TRIAPP), sandbox/staging-verified only, live-verified 0%, revenue USD 0 until settled.",
    product_service_dna: input.title,
    audience_intelligence: "Owner Dani uses TRI daily on Samsung: plain language, buttons work or show exact error.",
    expert_role: "principal engineer: architecture, debug, review, minimal patch",
    task_objective: `Problem: ${input.problem}${input.currentBehaviour ? ` Current behaviour: ${input.currentBehaviour}` : ""}`,
    research_evidence: `Files in scope: ${input.filesInScope.join(", ")}. Must not change: ${input.mustNotChange.join(", ")}.`,
    creative_direction: "Smallest correct change; reuse existing modules; name what was reused.",
    production_methodology: `Acceptance (frozen): ${input.acceptanceCriteria.join(" | ")}. Tests: ${input.testsToRun.join(", ")}. Rollback path named before merge.`,
    provider_instructions: "Claude lane via owner secure sign-in/export/API cap; subscription is not API. Patch audited line-by-line on import.",
    quality_acceptance_criteria: `Independent score >=${PROMPT_QUALITY_GATE}/100 on ${QUALITY_RUBRICS.coding_packet.id}; full test suite + guards + secret scan with exact counts.`,
    verified_learning: "Record packet hash, patch diff summary, test counts and defects found in review.",
    output_contract: "Patch/diff + tests added + evidence (counts, exact head) + verified/partial/blocked. Prose-only output fails.",
  }, [
    "acceptance criteria frozen before coding; definition of done explicit",
    "no secret/personal/LEX content in packet (scanned)",
    "tests named and run; counts reported, blocked != passed",
    "merge only CI green exact head; deploy never implied by merge",
  ]);
}

/** Marketing/selling prompt (consent-first, proof-priced). */
export function buildMarketingSellingPrompt(input: {
  business: string; audience: string; pain: string; desire: string; offer: string;
  proof: string; priceVerified: boolean; keyword: string; cta: string; objections: string[];
}): BuiltPrompt {
  requireFields(input as unknown as Record<string, unknown>,
    ["business", "audience", "pain", "desire", "offer", "proof", "keyword", "cta", "objections"], "selling brief");
  if (!input.priceVerified) throw new ValidationError("price must be market-checked and match checkout before offering");
  const lane = KEYWORD_LANES[input.keyword.trim().toUpperCase()];
  if (!lane) throw new ValidationError(`keyword "${input.keyword}" not in keyword law`);
  return finish("marketing_selling", {
    global_constitution: CONSTITUTION,
    security_authorization_policy: "Consent + suppression govern outreach; outbound off by default; exact-batch approval before any send/publish; USD 5/day prepaid cap.",
    business_dna: input.business,
    product_service_dna: `Offer: ${input.offer}. Proof: ${input.proof}. Price market-checked, matches checkout.`,
    audience_intelligence: `Audience: ${input.audience}. Pain: ${input.pain}. Desire: ${input.desire}.`,
    expert_role: "direct-response strategist + ethical sales psychologist",
    task_objective: `Hook -> story turn -> proof -> objection handling (${input.objections.join("; ")}) -> one CTA.`,
    research_evidence: "Audience words, competitor technique and platform evidence attached; claims cited, never invented.",
    creative_direction: "Story-first; design for sends/saves; native cut per platform, no watermarked reposts.",
    production_methodology: "3 hook variants, score independently, test smallest batch, kill/scale vs own median.",
    provider_instructions: "Any lane (Muse/ChatGPT/Claude) under same gates; human-paced, plan limits respected.",
    quality_acceptance_criteria: `Independent score >=${PROMPT_QUALITY_GATE}/100 on ${QUALITY_RUBRICS.marketing_selling.id}, zero critical defects.`,
    verified_learning: "Record hook, score, sends/saves, qualified replies and conversion per post; revenue only when settled.",
    output_contract: `Copy with exactly one keyword (${input.keyword.trim().toUpperCase()}, ${lane} lane) and one CTA (${input.cta}); limits stated honestly.`,
  }, [
    "price verified vs checkout; proof real and cited",
    "one keyword + one CTA; consent basis named",
    "no fabricated scarcity/claims; objections answered",
    "conversion metric + kill/scale rule defined before launch",
  ]);
}

export interface QualityScore {
  rubricId: string; total: number; pass: boolean;
  criticalDefects: string[]; weakest: Array<{ id: string; lost: number }>;
  redoBrief: string[];
}

/**
 * Independent red-team scoring. Producer cannot self-certify; any critical
 * defect fails regardless of total; missing criteria score zero.
 */
export function scorePromptOutput(input: {
  domain: PromptDomain;
  criterionScores: Record<string, number>;
  criticalDefects?: string[];
  producerId: string; scorerId: string;
}): QualityScore {
  const rubricDef = QUALITY_RUBRICS[input.domain];
  const critical = [...(input.criticalDefects ?? [])];
  if (!input.producerId?.trim() || !input.scorerId?.trim()) critical.push("producer and scorer ids required");
  else if (input.producerId === input.scorerId) critical.push("producer cannot self-certify (independent scorer required)");
  let total = 0;
  const weakest: Array<{ id: string; lost: number }> = [];
  for (const c of rubricDef.criteria) {
    const raw = input.criterionScores[c.id];
    const score = typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.min(c.weight, raw)) : 0;
    if (raw === undefined) critical.push(`missing criterion score: ${c.id}`);
    total += score;
    if (score < c.weight) weakest.push({ id: c.id, lost: Math.round((c.weight - score) * 10) / 10 });
  }
  weakest.sort((a, b) => b.lost - a.lost);
  total = Math.round(total * 10) / 10;
  const pass = total >= PROMPT_QUALITY_GATE && critical.length === 0;
  return {
    rubricId: rubricDef.id, total, pass, criticalDefects: critical, weakest,
    redoBrief: pass ? [] : [
      ...critical.map((d) => `CRITICAL: ${d}`),
      ...weakest.slice(0, 3).map((w) => `Improve ${w.id} (lost ${w.lost} pts): ${rubricDef.criteria.find((c) => c.id === w.id)!.evidence}`),
    ],
  };
}

/** Iteration loop: max 3 attempts, then escalate with evidence, never loop silently. */
export function planIteration(input: {
  attempts: Array<{ total: number; pass: boolean }>;
}): { action: "accept" | "redo" | "escalate_owner"; attempt: number; reason: string } {
  const n = input.attempts.length;
  const last = input.attempts[n - 1];
  if (last?.pass) return { action: "accept", attempt: n, reason: `passed >=${PROMPT_QUALITY_GATE} with zero critical defects` };
  if (n >= MAX_ITERATIONS) {
    return { action: "escalate_owner", attempt: n, reason: `${MAX_ITERATIONS} attempts without passing; show best attempt + redo briefs, one owner decision (change story/offer or accept draft)` };
  }
  const trend = n >= 2 && last && input.attempts[n - 2] && last.total <= input.attempts[n - 2]!.total
    ? "score not improving: change the story/angle, not just wording"
    : "apply redo brief weakest-first, one variable per attempt";
  return { action: "redo", attempt: n + 1, reason: trend };
}
