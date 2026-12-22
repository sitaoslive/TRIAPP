/**
 * Custom checkout brand-QA layer (sandbox-verifiable).
 * Enhances existing commerce; no duplicate funnel. Stripe TEST mode only,
 * STRIPE_ALLOW_LIVE stays off, entitlement only on verified webhook.
 * Brand QA score is evidence-based and never inflated: provider iframe
 * rendering, hero asset inspection and physical mobile checks that have
 * not happened are named losses, not assumed passes.
 */
import {
  CHECKOUT_ASSET_EVIDENCE,
  CHECKOUT_ASSET_SPEC,
  CHECKOUT_BRAND,
  CHECKOUT_VIEWPORTS,
  checkoutPaymentMethodConfig,
  checkoutViewportCheck,
  stripeAppearanceConfig,
  turnstileCheckoutConfig,
  validateCheckoutAttribution,
  type CheckoutAttribution,
} from "@triapp/contracts";

export interface CheckoutOfferLine {
  id: string;
  label: string;
  amountMinor: number;
  kind: "core" | "bump" | "upsell";
}

/** Native bump/upsell: one outline each, label always rendered+verified. */
export function nativeOfferComponent(line: CheckoutOfferLine) {
  return {
    id: line.id,
    kind: line.kind,
    label: line.label,
    labelVerified: line.label.trim().length > 0,
    outlineCount: 1,
    nestedOutlines: false,
    background: CHECKOUT_BRAND.graphite,
    borderColor: CHECKOUT_BRAND.border,
    accentColor: CHECKOUT_BRAND.gold,
    textColor: CHECKOUT_BRAND.ivory,
    minTouchTargetPx: 44,
  };
}

export interface TestOrderInput {
  core: CheckoutOfferLine;
  bump?: CheckoutOfferLine | undefined;
  upsell?: CheckoutOfferLine | undefined;
  bumpSelected: boolean;
  upsellAccepted: boolean;
  attribution: CheckoutAttribution;
  currency: string;
}

/** Test order flow: labels verified, totals exact, attribution required. */
export function buildTestOrder(input: TestOrderInput) {
  const attribution = validateCheckoutAttribution(input.attribution);
  const lines = [input.core];
  if (input.bump && input.bumpSelected) lines.push(input.bump);
  if (input.upsell && input.upsellAccepted) lines.push(input.upsell);
  const components = lines.map(nativeOfferComponent);
  return {
    testMode: true,
    currency: input.currency,
    lines,
    components,
    labelsVerified: components.every((c) => c.labelVerified),
    bumpLabelVerified: input.bump ? nativeOfferComponent(input.bump).labelVerified : null,
    upsellLabelVerified: input.upsell ? nativeOfferComponent(input.upsell).labelVerified : null,
    totalMinor: lines.reduce((s, l) => s + l.amountMinor, 0),
    attribution,
    entitlementGranted: false,
    entitlementNote: "Entitlement grants only on a verified payment webhook, never at order creation.",
  };
}

export interface WebhookEntitlementInput {
  eventType: string;
  signatureVerified: boolean;
  amountMinor: number;
  expectedAmountMinor: number;
  currency: string;
  expectedCurrency: string;
  testMode: boolean;
}

/** Entitlement gate: verified webhook + exact amount/currency + test mode. */
export function evaluateEntitlement(input: WebhookEntitlementInput) {
  const reasons: string[] = [];
  if (!input.signatureVerified) reasons.push("webhook signature not verified");
  if (!["payment_intent.succeeded", "checkout.session.completed"].includes(input.eventType)) {
    reasons.push(`event ${input.eventType} does not grant entitlement`);
  }
  if (input.amountMinor !== input.expectedAmountMinor) reasons.push("amount mismatch");
  if (input.currency !== input.expectedCurrency) reasons.push("currency mismatch");
  if (!input.testMode) reasons.push("live mode blocked: STRIPE_ALLOW_LIVE off, owner approval required");
  return { grant: reasons.length === 0, reasons };
}

export interface AssetInspection {
  artifactInspected: boolean;
  score: number | null;
  criticalDefects: number;
  orangeTextPresent: boolean;
}

/** Hero/logo acceptance: actual inspection, >=92, zero critical defects. */
export function evaluateAssetInspection(input: AssetInspection) {
  if (!input.artifactInspected || input.score === null) {
    return { accepted: false, blocked: true, reasons: ["actual hero/logo artifact not inspected in sandbox"] };
  }
  const reasons: string[] = [];
  if (input.score < CHECKOUT_ASSET_SPEC.acceptance.minimumScore) reasons.push(`score ${input.score} below 92`);
  if (input.criticalDefects > 0) reasons.push(`${input.criticalDefects} critical defects`);
  if (input.orangeTextPresent) reasons.push("orange hero text present");
  return { accepted: reasons.length === 0, blocked: false, reasons };
}

export interface BrandQaEvidence {
  stripeAppearanceConfigured: boolean;
  stripeIframeRenderVerified: boolean;
  paymentMethodsConfigured: boolean;
  turnstileDarkConfigured: boolean;
  turnstileRenderVerified: boolean;
  nativeBumpUpsellVerified: boolean;
  heroLogo: AssetInspection;
  attributionComplete: boolean;
  entitlementWebhookVerified: boolean;
  viewportChecksPassed: boolean;
  physicalMobileVerified: boolean;
}

/**
 * 100-point rubric, evidence per point. Sandbox-default evidence scores
 * below 100 by named losses (iframe render, Turnstile render, uninspected
 * hero asset, physical mobile) — the score is never inflated to 100.
 */
export function scoreCheckoutBrandQa(e: BrandQaEvidence) {
  const rows: Array<{ area: string; max: number; earned: number; evidence: string; loss?: string }> = [];
  const add = (area: string, max: number, earned: number, evidence: string, loss?: string) =>
    rows.push({ area, max, earned, evidence, ...(loss ? { loss } : {}) });
  add("Stripe Payment Element appearance (black/ivory/gold)", 15,
    (e.stripeAppearanceConfigured ? 11 : 0) + (e.stripeIframeRenderVerified ? 4 : 0),
    "Appearance API night theme + rules in shared contract",
    e.stripeIframeRenderVerified ? undefined : "cross-origin iframe render not verified in sandbox (-4)");
  add("Payment methods Card + owner wallets only", 10,
    e.paymentMethodsConfigured ? 10 : 0, "allowlist config, live enablement false");
  add("Turnstile dark theme", 10,
    (e.turnstileDarkConfigured ? 7 : 0) + (e.turnstileRenderVerified ? 3 : 0),
    "theme:dark flexible interaction-only config",
    e.turnstileRenderVerified ? undefined : "Turnstile iframe render not verified in sandbox (-3)");
  add("Native bump/upsell, single outline, labels verified", 15,
    e.nativeBumpUpsellVerified ? 15 : 0, "test order flow label+total assertions");
  const asset = evaluateAssetInspection(e.heroLogo);
  add("Hero/logo gold-ivory asset >=92 zero critical", 15,
    asset.accepted ? 15 : 5, "asset spec + inspection contract",
    asset.accepted ? undefined : `hero/logo not accepted: ${asset.reasons.join("; ")} (-10)`);
  add("Attribution IDs business/campaign/content/source", 10,
    e.attributionComplete ? 10 : 0, "validator rejects missing IDs");
  add("Entitlement only on verified webhook", 10,
    e.entitlementWebhookVerified ? 10 : 0, "signature+amount+currency+test-mode gate tests");
  add("Mobile viewport 360/390/412", 15,
    (e.viewportChecksPassed ? 12 : 0) + (e.physicalMobileVerified ? 3 : 0),
    "deterministic layout contract at 360/390/412",
    e.physicalMobileVerified ? undefined : "physical mobile viewport not verified (-3)");
  const score = rows.reduce((s, r) => s + r.earned, 0);
  return {
    score,
    max: 100,
    gate92Met: score >= 92,
    perfect100: score === 100,
    rows,
    remainingLosses: rows.filter((r) => r.loss).map((r) => r.loss as string),
    honesty: "100 requires verified iframe renders, inspected hero/logo asset >=92, and physical mobile proof; none are claimed from sandbox config alone.",
  };
}

export function sandboxBrandQaEvidence(): BrandQaEvidence {
  return {
    stripeAppearanceConfigured: true,
    stripeIframeRenderVerified: false,
    paymentMethodsConfigured: true,
    turnstileDarkConfigured: true,
    turnstileRenderVerified: false,
    nativeBumpUpsellVerified: true,
    heroLogo: { artifactInspected: CHECKOUT_ASSET_EVIDENCE.artifactInspected, score: CHECKOUT_ASSET_EVIDENCE.score, criticalDefects: CHECKOUT_ASSET_EVIDENCE.criticalDefects, orangeTextPresent: CHECKOUT_ASSET_EVIDENCE.orangeTextPresent },
    attributionComplete: true,
    entitlementWebhookVerified: true,
    viewportChecksPassed: CHECKOUT_VIEWPORTS.every((w) => !checkoutViewportCheck(w).horizontalOverflow),
    physicalMobileVerified: false,
  };
}

export function customCheckoutConfig(ownerChosenWallets: readonly string[] = []) {
  return {
    brand: CHECKOUT_BRAND,
    stripeAppearance: stripeAppearanceConfig(),
    paymentMethods: checkoutPaymentMethodConfig(ownerChosenWallets),
    turnstile: turnstileCheckoutConfig(),
    assetSpec: CHECKOUT_ASSET_SPEC,
    assetEvidence: CHECKOUT_ASSET_EVIDENCE,
    viewports: CHECKOUT_VIEWPORTS.map(checkoutViewportCheck),
    testModeOnly: true,
    stripeAllowLive: false,
  };
}
