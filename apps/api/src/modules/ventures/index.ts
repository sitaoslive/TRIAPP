/**
 * TRINITY VENTURES — Business Discovery, SEO & Revenue Acceleration
 * (§§1–55). Shared capability inside the Digital Revenue Engine,
 * enhance-only over Revenue Engine/Growth/workforce/Sellbird-disabled/
 * Marketing Skills/OmniRoute-Qwen4/SENTINEL/APEX/HERMES/NEXUS/finance.
 *
 * Upstreams audited read-only, never executed or vendored:
 * ReverseBusiness MIT (own controlled adapter), AltoRank AGPL-3.0-only
 * (independent compatible capability, adapter disabled,
 * awaiting_license_review), ACA skills MIT (27 verified), ACA platform
 * FSL-1.1-ALv2 (internal/agency use; competing resale prohibited).
 * Defaults: outbound/publication/spend disabled, GHL sole CRM authority,
 * one execution provider per campaign, hypothetical never enters the
 * actual ledger, real revenue baseline USD 0, production NO-GO.
 */
export * from "./discovery.js";
export * from "./seo.js";
export * from "./acquisition.js";
export * from "./finance-ops.js";
export * from "./pilots.js";
export * from "./license-decisions.js";
export * from "./commissioning.js";

import { venturesDiscoveryCounts } from "./discovery.js";
import { venturesSeoCounts } from "./seo.js";
import { venturesAcquisitionCounts } from "./acquisition.js";
import { venturesFinanceOpsCounts } from "./finance-ops.js";
import { venturesLicenseDecisionsCounts } from "./license-decisions.js";
import { venturesCommissioningCounts } from "./commissioning.js";

export function venturesRegistryCounts() {
  return {
    discovery: venturesDiscoveryCounts(),
    seo: venturesSeoCounts(),
    acquisition: venturesAcquisitionCounts(),
    financeOps: venturesFinanceOpsCounts(),
    licenseDecisions: venturesLicenseDecisionsCounts(),
    commissioning: venturesCommissioningCounts(),
  };
}
