import type { MemoryRecord } from './context/context-isolation.js';
/**
 * PERMANENT RULE (owner directive 2026-12-24): Trinity's colors are canonical
 * brand memory. Never ask Dani what Trinity's colors are again — retrieve
 * from here. Changing these tokens requires an explicit owner directive.
 */
export const TRINITY_BRAND_COLORS = Object.freeze({
  obsidian: { hex: '#0A0A0A', role: 'eclipse black, primary dark surface (~70%)' },
  charcoal: { hex: '#1A1714', role: 'secondary dark surface / gradient' },
  ivory: { hex: '#F5EFE3', role: 'light surface and type on dark' },
  burntOrange: { hex: '#E86A17', role: 'primary accent, eclipse ring/CTA, at most 5% of surface, mainly thumbnail/hook' },
  champagneGold: { hex: '#C9A24B', role: 'commerce micro-accent only: numbers, prices, hairline rules; never fill/body/background' },
});
export const TRINITY_BRAND_RULE = Object.freeze({
  neverAskAgain: true,
  source: 'owner directive 2026-12-24; Design System V4 tokens',
  accentMaxShare: 0.05,
});
export function CompanyBrainGetTrinityColors(): typeof TRINITY_BRAND_COLORS { return TRINITY_BRAND_COLORS; }
export function CompanyBrainAnswerTrinityColorQuestion(): string {
  const c = TRINITY_BRAND_COLORS;
  return `Trinity colors (canonical, do not ask again): obsidian ${c.obsidian.hex}, charcoal ${c.charcoal.hex}, ivory ${c.ivory.hex}, burnt orange ${c.burntOrange.hex} (accent at most 5%), champagne gold ${c.champagneGold.hex} (commerce micro-accent only).`;
}
export function CompanyBrainTrinityBrandMemoryRecord(now = Date.now()): MemoryRecord {
  return { id: 'brand:trinity:colors', business: 'trinity', sensitivity: 'internal',
    text: CompanyBrainAnswerTrinityColorQuestion(), tags: ['brand', 'colors', 'permanent-rule'],
    createdAt: now, authority: 1, source: TRINITY_BRAND_RULE.source };
}
