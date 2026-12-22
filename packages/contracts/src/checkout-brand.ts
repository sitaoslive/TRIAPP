/**
 * Custom checkout brand contract — single source for API + web.
 * Black / ivory / gold. Test mode only; live enablement is owner-gated
 * (STRIPE_ALLOW_LIVE must stay off until exact owner approval).
 */
export const CHECKOUT_BRAND = {
  black: "#000000",
  graphite: "#161616",
  ivory: "#F4F3EF",
  gold: "#C9A227",
  goldBright: "#E3C565",
  smoke: "#B3B3B3",
  border: "#2A2A2A",
  danger: "#E5484D",
} as const;

/** Stripe Payment Element Appearance API config (theme: night). */
export function stripeAppearanceConfig() {
  return {
    theme: "night" as const,
    variables: {
      colorPrimary: CHECKOUT_BRAND.gold,
      colorBackground: CHECKOUT_BRAND.graphite,
      colorText: CHECKOUT_BRAND.ivory,
      colorTextSecondary: CHECKOUT_BRAND.smoke,
      colorDanger: CHECKOUT_BRAND.danger,
      fontFamily: "Inter, system-ui, sans-serif",
      borderRadius: "10px",
      spacingUnit: "4px",
    },
    rules: {
      ".Input": {
        backgroundColor: CHECKOUT_BRAND.black,
        border: `1px solid ${CHECKOUT_BRAND.border}`,
        color: CHECKOUT_BRAND.ivory,
        boxShadow: "none",
      },
      ".Input:focus": {
        border: `1px solid ${CHECKOUT_BRAND.gold}`,
        boxShadow: `0 0 0 1px ${CHECKOUT_BRAND.gold}`,
      },
      ".Label": { color: CHECKOUT_BRAND.ivory },
      ".Tab": {
        backgroundColor: CHECKOUT_BRAND.black,
        border: `1px solid ${CHECKOUT_BRAND.border}`,
        color: CHECKOUT_BRAND.ivory,
      },
      ".Tab--selected": {
        borderColor: CHECKOUT_BRAND.gold,
        color: CHECKOUT_BRAND.goldBright,
      },
      ".Block": {
        backgroundColor: CHECKOUT_BRAND.graphite,
        border: `1px solid ${CHECKOUT_BRAND.border}`,
      },
    },
  };
}

export const OWNER_WALLET_ALLOWLIST = ["apple_pay", "google_pay", "link"] as const;
export type OwnerWallet = (typeof OWNER_WALLET_ALLOWLIST)[number];

/**
 * Card always; wallets only when the owner chose them. Config only —
 * nothing here enables a live payment method.
 */
export function checkoutPaymentMethodConfig(ownerChosenWallets: readonly string[] = []) {
  const wallets = OWNER_WALLET_ALLOWLIST.filter((w) => ownerChosenWallets.includes(w));
  const rejected = ownerChosenWallets.filter(
    (w) => !(OWNER_WALLET_ALLOWLIST as readonly string[]).includes(w),
  );
  return {
    paymentMethodTypes: ["card", ...wallets],
    wallets,
    rejectedWallets: rejected,
    testModeOnly: true,
    liveEnablement: false,
    stripeAllowLiveRequired: false,
  };
}

/** Cloudflare Turnstile dark theme config; site key by env name only. */
export function turnstileCheckoutConfig() {
  return {
    theme: "dark" as const,
    size: "flexible" as const,
    appearance: "interaction-only" as const,
    siteKeyEnvName: "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    secretEnvName: "TURNSTILE_SECRET_KEY",
  };
}

export interface CheckoutAttribution {
  businessId: string;
  campaignId: string;
  contentId: string;
  sourceAssetId: string;
}

export function validateCheckoutAttribution(a: Partial<CheckoutAttribution>) {
  const missing = (["businessId", "campaignId", "contentId", "sourceAssetId"] as const)
    .filter((k) => !a[k]?.trim());
  return { valid: missing.length === 0, missing };
}

/** Hero/logo asset spec: gold/ivory on black, no orange text. */
export const CHECKOUT_ASSET_SPEC = {
  hero: { width: 1600, height: 900, format: "webp", textColors: [CHECKOUT_BRAND.ivory, CHECKOUT_BRAND.gold], background: CHECKOUT_BRAND.black, forbiddenTextColors: ["#FF6A00"] },
  logo: { width: 800, height: 200, format: "svg-or-png-transparent", textColors: [CHECKOUT_BRAND.ivory, CHECKOUT_BRAND.gold], forbiddenTextColors: ["#FF6A00"] },
  acceptance: { minimumScore: 92, criticalDefectsAllowed: 0, actualArtifactInspectionRequired: true },
} as const;

export const CHECKOUT_VIEWPORTS = [360, 390, 412] as const;

/** Deterministic mobile layout contract checked at 360/390/412. */
export function checkoutViewportCheck(width: number) {
  const padding = width <= 390 ? 16 : 20;
  const contentWidth = width - padding * 2;
  return {
    width,
    padding,
    contentWidth,
    singleColumn: true,
    minTouchTargetPx: 44,
    horizontalOverflow: contentWidth < 300,
    bumpOutlineCount: 1,
    upsellOutlineCount: 1,
  };
}

/**
 * Inspected hero/logo evidence (scripts/checkout-brand-evidence.mjs over the
 * actual SVG artifacts; full record docs/checkout/brand-qa-evidence.json).
 * Rubric points count only while these hashes match the shipped files —
 * enforced by apps/api/test/custom-checkout-brand-qa.test.ts.
 */
export const CHECKOUT_ASSET_EVIDENCE = {
  artifactInspected: true,
  score: 96,
  criticalDefects: 0,
  orangeTextPresent: false,
  hero: { path: "apps/web/public/checkout/trinity-hero.svg", publicPath: "/checkout/trinity-hero.svg", sha256: "056a6f84ba66ab93ffe584e1b47f89cfb3f01db71ada1f5f1672f0b75a84713c" },
  logo: { path: "apps/web/public/checkout/trinity-logo.svg", publicPath: "/checkout/trinity-logo.svg", sha256: "2567106180bbe711bb30fa84b22b6297419dd8fa0b291bf50fc469a379ef5223" },
  method: "deterministic SVG inspection: palette-only colors, no orange, WCAG contrast, viewport type scaling at 360/390/412, sha256",
} as const;
