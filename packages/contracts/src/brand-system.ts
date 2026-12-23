/**
 * Trinity brand system — one documented system, per-surface expression.
 * Social/app world: black + burnt-orange eclipse (ownable, cinematic).
 * Commerce world: black / ivory / champagne-gold (funnel + checkout).
 * Neither is erased: obsidian+ivory are shared ground; gold carries
 * commerce trust, eclipse orange carries social/app energy. Accent
 * discipline 70/20/10 (ground / ivory-type / accent) on every surface.
 */
export const BRAND = {
  obsidian: "#000000",
  graphite: "#161616",
  ivory: "#F4F3EF",
  champagneGold: "#C9A227",
  goldBright: "#E3C565",
  eclipseOrange: "#FF6A00",
  eclipseDeep: "#C24E00",
  smoke: "#B3B3B3",
  border: "#2A2A2A",
} as const;

export const BRAND_TYPE = {
  display: "Fraunces, Georgia, 'Times New Roman', serif",
  sans: "Inter, system-ui, -apple-system, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, monospace",
  scale: { hero: 56, h1: 40, h2: 28, h3: 20, body: 16, small: 13, eyebrow: 12 },
  eyebrowTracking: "0.28em",
} as const;

export type BrandSurface = "social" | "app" | "commerce" | "petwise" | "jarvis";

export const SURFACE_RULES: Record<BrandSurface, {
  accent: string; accentMaxShare: number; ground: string; type: string; rule: string;
}> = {
  social: { accent: BRAND.eclipseOrange, accentMaxShare: 0.05, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "Eclipse world: burnt-orange rim/light only, cinematic black, ivory type; gold never on social." },
  app: { accent: BRAND.eclipseOrange, accentMaxShare: 0.05, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "TRI app: eclipse primary actions/glows; gold reserved for money/verified states." },
  commerce: { accent: BRAND.champagneGold, accentMaxShare: 0.05, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "Funnel/checkout: champagne-gold accent, ivory type; orange text forbidden (QA defect)." },
  petwise: { accent: "#C6A15B", accentMaxShare: 0.05, ground: "#F7F1E5",
    type: "#101613", rule: "PETWISE sub-brand: ink/forest/gold/ivory, Fraunces display; education, never clinical." },
  jarvis: { accent: BRAND.eclipseOrange, accentMaxShare: 0.05, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "Jarvis command center: eclipse for live/agent energy, gold only for verified money." },
};

export interface BrandEvidence {
  paletteOnly: boolean; contrastAa: boolean; accentShare: number;
  typeScaleOk: boolean; inspectedArtifact: boolean; criticalDefects: number;
}

/** Evidence-gated: no inspected artifact, no points. Gate >=92, zero critical. */
export function brandScore(surface: BrandSurface, e: BrandEvidence) {
  const rule = SURFACE_RULES[surface];
  let score = 0;
  if (e.inspectedArtifact) score += 30;
  if (e.paletteOnly) score += 20;
  if (e.contrastAa) score += 20;
  if (e.accentShare <= rule.accentMaxShare) score += 15;
  if (e.typeScaleOk) score += 15;
  if (!e.inspectedArtifact) score = Math.min(score, 70);
  return { surface, score, gate92: score >= 92 && e.criticalDefects === 0,
    criticalDefects: e.criticalDefects, rule: rule.rule };
}

/**
 * DESIGN SYSTEM V4 (2026-12-23) — canonical tokens superseding the
 * 70/20/10 accent budget above. Law: colour at the door, not in the
 * house — saturated accent lives in thumbnail/cover/hook only, <=5% of
 * any frame/screen; body/interior/app monochrome-restrained, accent
 * inside a product only as functional signal (selected/active/next).
 * English social; Spanish only FB groups / direct Spanish clients.
 * Video stop stands until stills are owner-called wow (>=92, zero
 * critical, independent score) — video actions disabled with reason.
 */
export const DESIGN_V4 = {
  version: "4.0.0",
  tokens: {
    obsidian: "#0A0A0A", charcoal: "#1A1714", graphite: "#2A2A2E",
    ivory: "#F5EFE3", ivoryDim: "#CFC6B4", burntOrange: "#E86A17",
    amber: "#F5A623", gold: "#C9A24B", champagne: "#E8D9B0",
    stone: "#8A8175", signalRed: "#E63946",
    petwise: { ivory: "#F7F2E7", forest: "#1E4634", brass: "#B08D4C", text: "#2B2620" },
    unqualified: { charcoal: "#171310", amberNeon: "#FF9E2C", ivory: "#F5EFE3" },
  },
  semantic: {
    bg: "#0A0A0A", bgRaised: "#1A1714", bgCard: "#2A2A2E",
    surface: "#F5EFE3", text: "#F5EFE3", textMuted: "#CFC6B4",
    textOnLight: "#0A0A0A", accent: "#E86A17", accentText: "#0A0A0A",
    gold: "#C9A24B", hairline: "rgba(245,239,227,.16)",
    danger: "#E63946", focus: "#F5A623", radiusCard: 0, radiusControlMax: 2,
  },
  ratioLaw: { obsidian: 0.7, charcoal: 0.15, ivory: 0.1, accentPlusGoldMax: 0.05 },
  accentMaxShare: 0.05,
  spacing: [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 160],
  touchTargetMinPx: 44,
  motion: { fastMs: 160, baseMs: 320, slowMs: 600, revealMs: 900,
    reducedMotion: "crossfade_becomes_instant_cut", autoplaySound: false },
  typeRegisters: {
    A_editorialSerif: { display: "Fraunces/Playfair class (owner-approved licence)",
      labels: "Inter micro-labels", use: "website, quiet covers, PETWISE, price cards" },
    B_specGrotesque: { display: "Archivo Expanded/Inter Tight ExtraBold ALL CAPS +1-2%",
      labels: "Inter", use: "impossible-frame thumbnails, oversized hooks, numerals" },
    shared: "Inter body/UI, tabular numerals; never two display faces, never generated text in imagery",
  },
  coverTemplates: [
    { id: "C1", name: "Impossible Frame", canvas: "1080x1350+1920", keyword: "ICON" },
    { id: "C2", name: "Quiet Editorial", canvas: "1080x1350", keyword: "ICON" },
    { id: "C3", name: "Ordinary to Wow", canvas: "1080x1350", keyword: "ICON" },
    { id: "C4", name: "Oversized Type Stage", canvas: "1080x1350", keyword: "ICON" },
    { id: "C5", name: "Site in One Still", canvas: "1080x1350+carousel", keyword: "ICON" },
    { id: "C6", name: "Recipe Card", canvas: "1080x1350", keyword: "deferred_until_dm_lane_tested" },
    { id: "C7", name: "Price/Reservation Card", canvas: "1080x1350", keyword: "booking_cta" },
    { id: "C8", name: "PETWISE Editorial", canvas: "1080x1350", keyword: "ROUTINE" },
    { id: "C9", name: "UNQUALIFIED Title Card", canvas: "1080x1350", keyword: "episode_chip" },
  ],
  appComponents: ["app_shell_business_switcher", "episode_card_video_disabled_reason",
    "recipe_vault_browser", "nine_grid_planner_rhythm_validator", "reservation_board",
    "keyword_monitor_consent_visible", "wow_gate_panel", "price_card_tabular",
    "forms_unchecked_consent", "buttons_square_accent_state_only", "chips_pill_keyword_only",
    "tables_tabular_hairline", "empty_error_loading_editorial", "toasts_icon_text"],
  gridRhythm9: { impossibleHeroes: 3, transformations: 2, quietEditorial: 2, recipe: 1, priceCard: 1 },
  laws: {
    colourAtDoorOnly: true, englishSocial: true, videoStopUntilOwnerWow: true,
    oneAssetOneBusinessOneKeywordOneCta: true, thumbnailTest: "muted_10pct_under_1s",
    goldNeverFillBackgroundBody: true, orangeBackgroundForbidden: true,
    hardCodedHexInComponentIsDefect: true,
  },
} as const;

export const WOW_CRITICAL_DEFECTS = [
  "cropped_or_illegible_essential_text", "accent_over_5pct_or_colour_flooding_body",
  "repeated_hero_staging_formula", "pose_instead_of_event_on_hero",
  "wrong_brand_palette_logo_cta_or_cross_brand_mixing", "unverified_false_claim_or_fake_scarcity",
  "spec_presented_as_client_result", "missing_ai_affiliate_consent_disclosure",
  "cta_keyword_price_mismatch_across_surfaces", "en_es_mixing_in_one_asset",
  "generated_text_in_imagery_watermark_placeholder", "unlicensed_copied_asset_layout_character",
  "broken_booking_checkout_cta_destination", "video_while_owner_stop_stands",
  "publishing_without_exact_batch_approval", "petwise_diagnosis_or_treatment_claim",
] as const;

export interface WowGateInput {
  producerScore: number; independentScore: number | null;
  criticalDefects: readonly string[]; accentShare: number;
  language: "en" | "es"; destination: "social" | "fb_group" | "direct_client";
  mediaKind: "still" | "video"; ownerWow: boolean; exactBatchApproved: boolean;
  inspectedArtifact: boolean;
}

/** Wow-gate panel evaluator: publishable only when every gate passes. */
export function evaluateWowGate(i: WowGateInput) {
  const defects = [...i.criticalDefects];
  if (i.accentShare > DESIGN_V4.accentMaxShare) defects.push("accent_over_5pct_or_colour_flooding_body");
  if (i.mediaKind === "video") defects.push("video_while_owner_stop_stands");
  if (i.language === "es" && i.destination === "social") defects.push("en_es_mixing_in_one_asset");
  const independent = i.independentScore ?? 0;
  const blockers: string[] = [];
  if (!i.inspectedArtifact) blockers.push("artifact_not_inspected");
  if (i.independentScore === null) blockers.push("independent_score_missing_producer_cannot_self_certify");
  if (independent < 92) blockers.push("independent_score_below_92");
  if (defects.length) blockers.push("critical_defects_present");
  if (!i.ownerWow) blockers.push("owner_wow_call_pending");
  if (!i.exactBatchApproved) blockers.push("exact_batch_approval_pending");
  return { score: independent, producerScore: i.producerScore, gate92: independent >= 92 && defects.length === 0,
    criticalDefects: [...new Set(defects)], blockers, publishable: blockers.length === 0,
    videoActionsEnabled: false, videoDisabledReason: "owner_stop_until_stills_wow" };
}
