/**
 * P1-14 — Brand design-token enforcement for the creative pipeline.
 *
 * Trinity house tokens (blueprint §10): black #000000, graphite #161616,
 * orange #FF6A00, editorial white #F4F3EF, smoke #B3B3B3; Archivo
 * (headlines), Inter (body), Cormorant Garamond italic (editorial quotes).
 * These mirror the CSS variables already shipped in apps/web globals.css.
 *
 * Client identity is preserved: when a client brand profile is supplied it
 * REPLACES the Trinity tokens for that project — Trinity orange is then a
 * violation like any other off-palette colour, never forced onto client work.
 */

export interface BrandProfile {
  /** "trinity" for house work, otherwise the client brand identifier. */
  brandId: string;
  colors: string[];
  fonts: string[];
}

export const TRINITY_BRAND_PROFILE: BrandProfile = {
  brandId: "trinity",
  colors: ["#000000", "#161616", "#FF6A00", "#F4F3EF", "#B3B3B3"],
  fonts: ["Archivo", "Inter", "Cormorant Garamond"],
};

export interface BrandUsage {
  colorsUsed: string[];
  fontsUsed: string[];
}

export interface BrandViolation {
  kind: "off_palette_color" | "off_brand_font" | "usage_not_declared" | "invalid_color";
  value: string;
  detail: string;
}

/** Normalise #RGB / #RRGGBB / #RRGGBBAA (alpha dropped) to #RRGGBB upper. */
export function normalizeHexColor(value: string): string | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  if (!match?.[1]) return undefined;
  const hex = match[1].toUpperCase();
  if (hex.length === 3) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  return `#${hex.slice(0, 6)}`;
}

/** Font family match ignoring weight/style suffixes ("Archivo ExtraBold" -> Archivo). */
function fontMatches(used: string, allowed: string): boolean {
  const u = used.trim().toLowerCase();
  const a = allowed.trim().toLowerCase();
  return u === a || u.startsWith(`${a} `) || u.startsWith(`${a}-`);
}

/**
 * Validate declared brand usage against the active profile. An undeclared
 * usage is itself a violation: QA cannot certify brand compliance it cannot
 * see. Returns every violation (empty array = compliant).
 */
export function validateBrandUsage(
  profile: BrandProfile,
  usage: BrandUsage | undefined,
): BrandViolation[] {
  if (!usage || (usage.colorsUsed.length === 0 && usage.fontsUsed.length === 0)) {
    return [{
      kind: "usage_not_declared",
      value: "",
      detail: `brand usage (colors/fonts) not declared; cannot verify ${profile.brandId} token compliance`,
    }];
  }
  const violations: BrandViolation[] = [];
  const palette = new Set(
    profile.colors.map((c) => normalizeHexColor(c)).filter((c): c is string => Boolean(c)),
  );
  for (const color of usage.colorsUsed) {
    const normalized = normalizeHexColor(color);
    if (!normalized) {
      violations.push({ kind: "invalid_color", value: color, detail: `"${color}" is not a hex colour` });
    } else if (!palette.has(normalized)) {
      violations.push({
        kind: "off_palette_color",
        value: normalized,
        detail: profile.brandId === "trinity"
          ? `${normalized} is not a Trinity token (${[...palette].join(", ")})`
          : `${normalized} is not in client brand "${profile.brandId}" palette; client identity must be preserved (no Trinity tokens forced)`,
      });
    }
  }
  for (const font of usage.fontsUsed) {
    if (!profile.fonts.some((allowed) => fontMatches(font, allowed))) {
      violations.push({
        kind: "off_brand_font",
        value: font,
        detail: `"${font}" is not an approved ${profile.brandId} font (${profile.fonts.join(", ")})`,
      });
    }
  }
  return violations;
}
