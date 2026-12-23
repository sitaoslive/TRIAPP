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
  social: { accent: BRAND.eclipseOrange, accentMaxShare: 0.1, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "Eclipse world: burnt-orange rim/light only, cinematic black, ivory type; gold never on social." },
  app: { accent: BRAND.eclipseOrange, accentMaxShare: 0.1, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "TRI app: eclipse primary actions/glows; gold reserved for money/verified states." },
  commerce: { accent: BRAND.champagneGold, accentMaxShare: 0.1, ground: BRAND.obsidian,
    type: BRAND.ivory, rule: "Funnel/checkout: champagne-gold accent, ivory type; orange text forbidden (QA defect)." },
  petwise: { accent: "#C6A15B", accentMaxShare: 0.1, ground: "#F7F1E5",
    type: "#101613", rule: "PETWISE sub-brand: ink/forest/gold/ivory, Fraunces display; education, never clinical." },
  jarvis: { accent: BRAND.eclipseOrange, accentMaxShare: 0.1, ground: BRAND.obsidian,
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
