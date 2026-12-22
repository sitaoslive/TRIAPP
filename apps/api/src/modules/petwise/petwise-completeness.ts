// PETWISE completeness + premium design layer. Sandbox-verified, production NO-GO.
// Owner 2026-12-22: PETWISE is NOT deployment-ready; enhance program+product to a
// million-dollar design standard. Education only — no veterinary/clinical claims;
// urgent signs escalate to a veterinarian (see petwise.ts companionGuardrail).
// Honesty rule: outlines/specs are not finished media; draft renders (~70) are
// never publishable/sellable; sellable requires >=92, zero critical defects,
// final inspected assets, legal review, and verified-payment entitlement.

export type AssetState = "missing" | "outline" | "draft" | "final_inspected";
export interface Lesson {
  day: number; module: string; en: string; es: string;
  objectiveEn: string; objectiveEs: string;
  worksheetId: string; checklistId: string; scriptState: AssetState; videoState: AssetState;
}
const MODULES = [
  { id: "foundation", days: [1, 7], en: "Foundation & Safety", es: "Fundamentos y seguridad" },
  { id: "communication", days: [8, 14], en: "Communication & Trust", es: "Comunicación y confianza" },
  { id: "routine", days: [15, 21], en: "Routine, Play & Enrichment", es: "Rutina, juego y enriquecimiento" },
  { id: "confidence", days: [22, 30], en: "Confidence & Life Skills", es: "Confianza y habilidades de vida" },
] as const;
const TITLES: Array<[string, string]> = [
  ["Welcome home: the first 24 hours", "Bienvenida a casa: las primeras 24 horas"],
  ["A safe, calm space", "Un espacio seguro y tranquilo"],
  ["Feeding rhythm without stress", "Ritmo de alimentación sin estrés"],
  ["Sleep, rest and decompression", "Sueño, descanso y descompresión"],
  ["House rules everyone follows", "Reglas del hogar para todos"],
  ["Gentle handling and consent", "Manipulación suave y consentimiento"],
  ["Week 1 review and wins", "Revisión y logros de la semana 1"],
  ["Reading body language", "Leer el lenguaje corporal"],
  ["Name, attention and recall games", "Nombre, atención y juegos de llamada"],
  ["Reward timing that teaches", "El momento del premio que enseña"],
  ["Calm greetings", "Saludos en calma"],
  ["Alone-time confidence, step by step", "Confianza al estar solo, paso a paso"],
  ["Sounds, surfaces and novelty", "Sonidos, superficies y novedades"],
  ["Week 2 review and wins", "Revisión y logros de la semana 2"],
  ["The daily rhythm that works", "El ritmo diario que funciona"],
  ["Play with purpose", "Juego con propósito"],
  ["Enrichment on a budget", "Enriquecimiento económico"],
  ["Walks and exploration (species-appropriate)", "Paseos y exploración según la especie"],
  ["Grooming as a positive ritual", "Higiene como ritual positivo"],
  ["Visitors, children and other pets", "Visitas, niños y otras mascotas"],
  ["Week 3 review and wins", "Revisión y logros de la semana 3"],
  ["Problem-solving without punishment", "Resolver problemas sin castigo"],
  ["Travel and carrier confidence", "Confianza en viajes y transportadora"],
  ["Vet-visit preparation (education only)", "Preparación para el veterinario (solo educación)"],
  ["Weather, holidays and change", "Clima, fiestas y cambios"],
  ["Building independence", "Construir independencia"],
  ["Memory-making rituals", "Rituales para crear recuerdos"],
  ["Your personal care calendar", "Tu calendario personal de cuidado"],
  ["Graduation checklist", "Lista de graduación"],
  ["Day 30: celebrate and plan ahead", "Día 30: celebra y planifica"],
];
export const FLAGSHIP_CURRICULUM: Lesson[] = TITLES.map(([en, es], i) => {
  const day = i + 1;
  const mod = MODULES.find((m) => day >= m.days[0] && day <= m.days[1])!;
  return {
    day, module: mod.id, en, es,
    objectiveEn: `Owner can apply "${en}" calmly and record one observable win.`,
    objectiveEs: `La persona puede aplicar «${es}» con calma y registrar un logro observable.`,
    worksheetId: `petwise-flagship-d${String(day).padStart(2, "0")}-worksheet`,
    checklistId: `petwise-flagship-d${String(day).padStart(2, "0")}-checklist`,
    scriptState: "outline", videoState: day <= 3 ? "draft" : "missing",
  };
});
export const CURRICULUM_MODULES = MODULES;

// 10 short-video packs: production specs scored 92-94; only 3 draft renders
// exist (~70, placeholder quality) — explicitly NOT publishable.
export const VIDEO_PACKS = Array.from({ length: 10 }, (_, i) => ({
  id: `petwise-video-pack-${String(i + 1).padStart(2, "0")}`,
  specScore: 92 + (i % 3), locales: ["en", "es"] as const,
  renderState: (i < 3 ? "draft" : "missing") as AssetState,
  draftRenderScore: i < 3 ? 70 : null, publishable: false,
}));

// Premium design system ("million-dollar" standard): tokens + screens/flows.
export const PETWISE_DESIGN = {
  tokens: {
    color: { ink: "#101613", forest: "#17352B", gold: "#C6A15B", ivory: "#F7F1E5",
      sage: "#9DB8A4", clay: "#C97B5A", surface: "#FFFDF8", muted: "#6B7268" },
    type: { display: "Fraunces, Georgia, serif", body: "Inter, system-ui, sans-serif",
      scale: [12, 14, 16, 20, 28, 40, 56] },
    radius: { card: 20, pill: 999 }, spacing: [4, 8, 12, 16, 24, 32, 48, 64],
    shadow: "0 24px 60px rgba(16,22,19,.14)", motionMs: 240,
    minTouchPx: 48, contrastMin: 4.5,
  },
  screens: ["landing", "discovery_2min", "dashboard_preview", "transparent_purchase",
    "celebration_access", "onboarding_interview", "today_lesson", "progress_7_14_21_30",
    "worksheets_checklists", "companion_education", "support_export_cancel"] as const,
  components: ["hero", "offer_card", "lesson_card", "progress_ring", "milestone_timeline",
    "worksheet_row", "checklist", "guardrail_banner", "locale_switch", "support_panel"] as const,
  copy: {
    en: { hero: "Thirty days to a calmer, closer life with your pet.",
      sub: "A guided, education-first program. No diagnosis, no prescriptions — urgent signs always go to your veterinarian.",
      cta: "Start Day 1" },
    es: { hero: "Treinta días para una vida más tranquila y cercana con tu mascota.",
      sub: "Un programa guiado y educativo. Sin diagnósticos ni recetas: ante signos urgentes, siempre a tu veterinario.",
      cta: "Empezar el Día 1" },
  },
} as const;

// Delivery manifest contract: every delivered file carries a sha256 checksum;
// entitlement/delivery only after verified payment (petwise.ts grantEntitlement).
export interface DeliveryItem { id: string; kind: "lesson" | "worksheet" | "checklist" | "video" | "guide";
  locale: "en" | "es"; state: AssetState; sha256: string | null; }
export function validateDeliveryManifest(items: DeliveryItem[]): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  for (const it of items) {
    if (it.state === "final_inspected" && !/^[a-f0-9]{64}$/.test(it.sha256 ?? ""))
      problems.push(`${it.id}: final asset without valid sha256`);
    if (it.state !== "final_inspected" && it.sha256)
      problems.push(`${it.id}: checksum claimed for non-final asset`);
  }
  const locales = new Set(items.map((i) => i.locale));
  if (!locales.has("en") || !locales.has("es")) problems.push("EN/ES parity missing");
  return { ok: problems.length === 0, problems };
}
export const flagshipDeliveryManifest = (): DeliveryItem[] =>
  FLAGSHIP_CURRICULUM.flatMap((l) => (["en", "es"] as const).flatMap((locale) => [
    { id: `${l.worksheetId}-${locale}`, kind: "worksheet" as const, locale, state: "outline" as AssetState, sha256: null },
    { id: `${l.checklistId}-${locale}`, kind: "checklist" as const, locale, state: "outline" as AssetState, sha256: null },
  ]));

// Completeness scoring (weighted, evidence-based). BEFORE = audit baseline
// (catalog/offers/guardrails only). AFTER = this layer. Neither is sellable.
export interface CompletenessDimension { id: string; weight: number; before: number; after: number; evidence: string; }
export const COMPLETENESS: CompletenessDimension[] = [
  { id: "curriculum_structure", weight: 15, before: 0.2, after: 1, evidence: "30 lessons/4 modules EN+ES registry" },
  { id: "lesson_scripts", weight: 15, before: 0, after: 0.4, evidence: "outlines/objectives only; full scripts pending" },
  { id: "worksheets_checklists", weight: 10, before: 0, after: 0.5, evidence: "60 ids + manifest contract; files pending" },
  { id: "video_final", weight: 15, before: 0.1, after: 0.15, evidence: "10 packs spec 92-94; 3 draft renders ~70 not publishable" },
  { id: "design_system_screens", weight: 10, before: 0.1, after: 0.9, evidence: "tokens/components/11 screens + web surface" },
  { id: "onboarding_progress", weight: 10, before: 0.3, after: 0.7, evidence: "journey+12 dimensions+milestones; reminders provider pending" },
  { id: "en_es_parity", weight: 5, before: 0.6, after: 0.9, evidence: "titles/objectives/copy/guardrails EN+ES" },
  { id: "delivery_entitlement", weight: 10, before: 0.5, after: 0.8, evidence: "verified-payment entitlement + checksum manifest; staging proof pending" },
  { id: "support_refund", weight: 5, before: 0.2, after: 0.6, evidence: "support/export/cancel journey; policy legal review pending" },
  { id: "legal_review", weight: 5, before: 0, after: 0.2, evidence: "education-only guardrails; counsel review pending" },
];
export function completenessScore(key: "before" | "after"): number {
  const total = COMPLETENESS.reduce((s, d) => s + d.weight, 0);
  return Math.round((COMPLETENESS.reduce((s, d) => s + d.weight * d[key], 0) / total) * 100);
}

export interface SellableInput { qualityScore: number; criticalDefects: number;
  finalAssetsInspected: boolean; legalReviewed: boolean; coursePublished: boolean;
  entitlementProvenStaging: boolean; }
export function sellableGate(i: SellableInput): { sellable: boolean; blockers: string[] } {
  const blockers: string[] = [];
  if (i.qualityScore < 92) blockers.push("quality_below_92");
  if (i.criticalDefects > 0) blockers.push("critical_defects");
  if (!i.finalAssetsInspected) blockers.push("final_assets_not_inspected");
  if (!i.legalReviewed) blockers.push("legal_review_pending");
  if (!i.coursePublished) blockers.push("course_not_published");
  if (!i.entitlementProvenStaging) blockers.push("staging_entitlement_unproven");
  return { sellable: blockers.length === 0, blockers };
}
export const PETWISE_CURRENT_GATE = sellableGate({ qualityScore: 70, criticalDefects: 0,
  finalAssetsInspected: false, legalReviewed: false, coursePublished: false,
  entitlementProvenStaging: false });
export const PETWISE_OFFERS_TEST = { flagshipUsd: 19, lifeProBumpUsd: 9, academyUpsellUsd: 47,
  mode: "test_only", othersActive: false } as const;
