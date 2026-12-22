import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const component = readFileSync(new URL("../src/components/CustomCheckout.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("custom checkout web surface", () => {
  it("native bump/upsell labels, test mode, entitlement honesty", () => {
    expect(component).toContain("Add the implementation checklist");
    expect(component).toContain("Upgrade: 30-day action lab");
    expect(component).toContain("Test mode checkout");
    expect(component).toContain("verified payment webhook");
    expect(component).toContain("stripeAppearanceConfig");
    expect(component).toContain("turnstileCheckoutConfig");
  });
  it("mobile breakpoints 360/390/412, single-outline offers, gold accent", () => {
    for (const w of [360, 390, 412]) expect(css).toContain(`max-width: ${w}px`);
    expect(css).toContain(".checkout-offer {");
    expect(css).toContain("#c9a227");
    expect(css).not.toContain(".checkout-offer .checkout-offer");
  });
});
