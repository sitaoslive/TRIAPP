"use client";
import { useMemo, useState } from "react";
import {
  CHECKOUT_ASSET_EVIDENCE,
  CHECKOUT_BRAND,
  checkoutPaymentMethodConfig,
  stripeAppearanceConfig,
  turnstileCheckoutConfig,
} from "@triapp/contracts";

/**
 * Custom checkout surface (canonical web place; no duplicate funnel).
 * Stripe Payment Element + Turnstile are cross-origin iframes: this
 * component carries their black/ivory/gold + dark-theme configuration and
 * renders native bump/upsell with a single outline each. TEST MODE only;
 * no live payment method is enabled here.
 */
const CORE = { id: "core", label: "TRINITY TO START", amountMinor: 1300 };
const BUMP = { id: "bump", label: "Add the implementation checklist", amountMinor: 900 };
const UPSELL = { id: "upsell", label: "Upgrade: 30-day action lab", amountMinor: 2900 };
const fmt = (minor: number) => `$${(minor / 100).toFixed(2)}`;

export function CustomCheckout() {
  const [bump, setBump] = useState(false);
  const [upsell, setUpsell] = useState(false);
  const total = CORE.amountMinor + (bump ? BUMP.amountMinor : 0) + (upsell ? UPSELL.amountMinor : 0);
  const config = useMemo(() => ({
    appearance: stripeAppearanceConfig(),
    paymentMethods: checkoutPaymentMethodConfig([]),
    turnstile: turnstileCheckoutConfig(),
  }), []);
  return (
    <main className="checkout-shell" data-testid="custom-checkout">
      <header className="checkout-hero">
        {/* Inspected gold/ivory artifacts; hashes pinned in CHECKOUT_ASSET_EVIDENCE. */}
        <img src={CHECKOUT_ASSET_EVIDENCE.logo.publicPath} alt="TRINITY AI" width={320} height={80} />
        <img src={CHECKOUT_ASSET_EVIDENCE.hero.publicPath} alt="TRINITY AI — Start with clarity" width={640} height={360} />
        <h1 style={{ color: CHECKOUT_BRAND.ivory }}>Start with clarity.</h1>
        <p className="checkout-sub">Test mode checkout — no live charge.</p>
      </header>
      <section className="checkout-card" aria-label="Order">
        <div className="checkout-line"><span>{CORE.label}</span><strong>{fmt(CORE.amountMinor)}</strong></div>
        <label className="checkout-offer">
          <input type="checkbox" checked={bump} onChange={(e) => setBump(e.target.checked)} />
          <span>{BUMP.label}</span><strong>{fmt(BUMP.amountMinor)}</strong>
        </label>
        <label className="checkout-offer">
          <input type="checkbox" checked={upsell} onChange={(e) => setUpsell(e.target.checked)} />
          <span>{UPSELL.label}</span><strong>{fmt(UPSELL.amountMinor)}</strong>
        </label>
        <div className="checkout-line checkout-total"><span>Total</span><strong>{fmt(total)}</strong></div>
      </section>
      <section
        className="checkout-card"
        aria-label="Payment"
        data-stripe-appearance-theme={config.appearance.theme}
        data-payment-methods={config.paymentMethods.paymentMethodTypes.join(",")}
        data-turnstile-theme={config.turnstile.theme}
      >
        <p>Card payment (Stripe Payment Element, test mode)</p>
        <p className="checkout-sub">Entitlement is granted only after a verified payment webhook.</p>
      </section>
    </main>
  );
}
