import { describe, expect, it } from "vitest";
import {
  buildTestOrder, customCheckoutConfig, evaluateAssetInspection, evaluateEntitlement,
  sandboxBrandQaEvidence, scoreCheckoutBrandQa,
} from "../src/modules/commerce/custom-checkout.js";
import { checkoutViewportCheck, CHECKOUT_VIEWPORTS } from "@triapp/contracts";

const attribution = { businessId: "trinity-ad", campaignId: "c1", contentId: "ct1", sourceAssetId: "src1" };

describe("custom checkout brand QA", () => {
  it("appearance is black/ivory/gold night theme, card + owner wallets only", () => {
    const c = customCheckoutConfig(["apple_pay", "paypal"]);
    expect(c.stripeAppearance.theme).toBe("night");
    expect(c.stripeAppearance.variables.colorBackground).toBe("#161616");
    expect(c.stripeAppearance.variables.colorPrimary).toBe("#C9A227");
    expect(c.paymentMethods.paymentMethodTypes).toEqual(["card", "apple_pay"]);
    expect(c.paymentMethods.rejectedWallets).toEqual(["paypal"]);
    expect(c.paymentMethods.liveEnablement).toBe(false);
    expect(c.turnstile.theme).toBe("dark");
    expect(c.stripeAllowLive).toBe(false);
  });
  it("test order verifies bump/upsell labels, single outline, exact total", () => {
    const o = buildTestOrder({
      core: { id: "core", label: "TRINITY TO START", amountMinor: 1300, kind: "core" },
      bump: { id: "bump", label: "Checklist", amountMinor: 900, kind: "bump" },
      upsell: { id: "upsell", label: "Action lab", amountMinor: 2900, kind: "upsell" },
      bumpSelected: true, upsellAccepted: true, currency: "USD", attribution,
    });
    expect(o.totalMinor).toBe(5100);
    expect(o.labelsVerified).toBe(true);
    expect(o.upsellLabelVerified).toBe(true);
    expect(o.components.every((c) => c.outlineCount === 1 && !c.nestedOutlines)).toBe(true);
    expect(o.entitlementGranted).toBe(false);
  });
  it("entitlement only on verified webhook, exact amount, test mode", () => {
    const base = { eventType: "checkout.session.completed", signatureVerified: true, amountMinor: 1300, expectedAmountMinor: 1300, currency: "USD", expectedCurrency: "USD", testMode: true };
    expect(evaluateEntitlement(base).grant).toBe(true);
    expect(evaluateEntitlement({ ...base, signatureVerified: false }).grant).toBe(false);
    expect(evaluateEntitlement({ ...base, amountMinor: 1200 }).grant).toBe(false);
    expect(evaluateEntitlement({ ...base, testMode: false }).grant).toBe(false);
  });
  it("hero asset blocked until actually inspected >=92 zero critical", () => {
    expect(evaluateAssetInspection({ artifactInspected: false, score: null, criticalDefects: 0, orangeTextPresent: false }).blocked).toBe(true);
    expect(evaluateAssetInspection({ artifactInspected: true, score: 95, criticalDefects: 0, orangeTextPresent: false }).accepted).toBe(true);
    expect(evaluateAssetInspection({ artifactInspected: true, score: 99, criticalDefects: 0, orangeTextPresent: true }).accepted).toBe(false);
  });
  it("viewport contract passes 360/390/412 without overflow", () => {
    for (const w of CHECKOUT_VIEWPORTS) {
      const v = checkoutViewportCheck(w);
      expect(v.horizontalOverflow).toBe(false);
      expect(v.minTouchTargetPx).toBeGreaterThanOrEqual(44);
      expect(v.bumpOutlineCount).toBe(1);
    }
  });
  it("sandbox QA score is honest: below 100 with named losses, 100 only with full evidence", () => {
    const s = scoreCheckoutBrandQa(sandboxBrandQaEvidence());
    expect(s.score).toBe(80);
    expect(s.perfect100).toBe(false);
    expect(s.remainingLosses.length).toBe(4);
    const full = scoreCheckoutBrandQa({
      ...sandboxBrandQaEvidence(),
      stripeIframeRenderVerified: true, turnstileRenderVerified: true,
      heroLogo: { artifactInspected: true, score: 96, criticalDefects: 0, orangeTextPresent: false },
      physicalMobileVerified: true,
    });
    expect(full.score).toBe(100);
    expect(full.gate92Met).toBe(true);
  });
});
