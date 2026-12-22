import { describe, expect, it } from "vitest";
import {
  advanceDmLane, creatorCommissionMinor, distributionStatus, evaluateAffiliateRevenue,
  evaluateGroupDistribution, evaluateYouTubeChannel, planApifyImport, routeKeyword,
  scoreCreator,
} from "../src/modules/growth/distribution.js";

describe("revenue distribution automation (sandbox)", () => {
  it("affiliate revenue counts only verified settled, active program, disclosed, in-language", () => {
    const ok = evaluateAffiliateRevenue({ programId: "highlevel", settledMinor: 10000,
      refundedMinor: 1000, evidenceKind: "verified_settled", disclosurePresent: true, language: "es" });
    expect(ok.countable).toBe(true); expect(ok.countableMinor).toBe(9000);
    expect(ok.disclosure).toContain("Divulgación");
    for (const bad of [
      { evidenceKind: "simulated" as const }, { evidenceKind: "test_mode" as const },
      { disclosurePresent: false }, { programId: "systeme" }, { programId: "hotmart", language: "en" as const },
    ]) {
      const r = evaluateAffiliateRevenue({ programId: "highlevel", settledMinor: 10000, refundedMinor: 0,
        evidenceKind: "verified_settled", disclosurePresent: true, language: "en", ...bad });
      expect(r.countable).toBe(false); expect(r.countableMinor).toBe(0);
    }
  });

  it("creator tiers 10k-100k, 50% digital / 15-20% studio, outreach draft-only OFF", () => {
    const c = scoreCreator({ handle: "ana.crea", followers: 45000, engagementRate: 0.04,
      language: "es", country: "MX", nicheFit: 90, fakeEngagementSuspected: false });
    expect(c.tier).toBe("micro_30_100k"); expect(c.eligible).toBe(true);
    expect(c.keyword).toBe("MAPA-ANACREA");
    expect(c.outreach.outboundEnabled).toBe(false);
    expect(creatorCommissionMinor(1300, "digital")).toBe(650);
    expect(creatorCommissionMinor(49700, "studio", 20)).toBe(9940);
    expect(creatorCommissionMinor(49700, "studio", 99)).toBe(9940); // clamped
    const out = scoreCreator({ handle: "x", followers: 500000, engagementRate: 0.01,
      language: "en", country: "US", nicheFit: 90, fakeEngagementSuspected: false });
    expect(out.eligible).toBe(false);
    const cross = scoreCreator({ handle: "y", followers: 20000, engagementRate: 0.05,
      language: "es", country: "CA", nicheFit: 90, fakeEngagementSuspected: false });
    expect(cross.eligible).toBe(false); expect(cross.reasons).toContain("language_market_mismatch");
  });

  it("group distribution requires admin permission, rules, value-first, no spam cross-posts", () => {
    const base = { platform: "facebook" as const, language: "en" as const, country: "US",
      adminPermission: true, groupRulesAllowPromo: true, valueFirstContent: true,
      identicalCrossPosts: 1, affiliateDisclosure: true, hasAffiliateLink: true };
    expect(evaluateGroupDistribution(base).allowed).toBe(true);
    expect(evaluateGroupDistribution({ ...base, adminPermission: false }).violations)
      .toContain("admin_permission_required");
    expect(evaluateGroupDistribution({ ...base, identicalCrossPosts: 12 }).violations)
      .toContain("identical_cross_post_spam");
    expect(evaluateGroupDistribution(base).publishEnabled).toBe(false);
  });

  it("youtube thresholds + 3/week cadence, revenue only settled payout", () => {
    const ch = evaluateYouTubeChannel({ id: "trinity-en", language: "en", niche: "AI",
      subscribers: 1200, watchHours12mo: 4100, shortsViews90d: 0, videosPerWeek: 3, originalContent: true });
    expect(ch.partnerProgramEligible).toBe(true); expect(ch.cadence.meetsTarget).toBe(true);
    const small = evaluateYouTubeChannel({ id: "trinity-es", language: "es", niche: "IA",
      subscribers: 10, watchHours12mo: 5, shortsViews90d: 100, videosPerWeek: 1, originalContent: false });
    expect(small.partnerProgramEligible).toBe(false); expect(small.reusedContentRisk).toBe(true);
  });

  it("keyword routing MAP/MAPA and reply-only DM lane with consent + suppression", () => {
    expect(routeKeyword("quiero el MAPA por favor").language).toBe("es");
    expect(routeKeyword("MAP please").language).toBe("en");
    expect(routeKeyword("hello").matched).toBe(false);
    const cold = advanceDmLane({ state: "awaiting_comment", event: "keyword_comment",
      initiatedByUser: false, suppressed: false, consentCheckbox: false });
    expect(cold.reason).toBe("reply_only_never_cold_dm"); expect(cold.sendEnabled).toBe(false);
    let s = advanceDmLane({ state: "awaiting_comment", event: "keyword_comment",
      initiatedByUser: true, suppressed: false, consentCheckbox: false });
    expect(s.state).toBe("public_reply_drafted");
    s = advanceDmLane({ state: s.state, event: "public_reply_approved",
      initiatedByUser: true, suppressed: false, consentCheckbox: false });
    s = advanceDmLane({ state: s.state, event: "dm_approved",
      initiatedByUser: true, suppressed: false, consentCheckbox: false });
    const noConsent = advanceDmLane({ state: s.state, event: "consent_form_submitted",
      initiatedByUser: true, suppressed: false, consentCheckbox: false });
    expect(noConsent.state).toBe("awaiting_consent");
    const consented = advanceDmLane({ state: s.state, event: "consent_form_submitted",
      initiatedByUser: true, suppressed: false, consentCheckbox: true });
    expect(consented.state).toBe("consented_tagged");
    expect(advanceDmLane({ state: "dm_drafted", event: "opt_out",
      initiatedByUser: true, suppressed: false, consentCheckbox: false }).state).toBe("suppressed");
  });

  it("apify import plan: do-not-contact, dedup, suppression, LEX isolation, Alpha Vision only", () => {
    const rec = { name: "Dental One", phone: "+1 305 555 0100", city: "Miami", country: "US",
      language: "en" as const, niche: "dental", rating: 3.9, reviews: 300, hasWebsite: false };
    const plan = planApifyImport([
      rec, { ...rec, name: "Dental One Copy" },
      { name: "Suppressed Spa", phone: "+1 305 555 0199", city: "Miami", country: "US",
        language: "en", niche: "med-spa", hasWebsite: true },
      { name: "Bufete X", city: "Bogotá", country: "CO", language: "es",
        niche: "legal", hasWebsite: true },
      { name: "Clínica Sol", city: "Bogotá", country: "CO", language: "es",
        niche: "dental", rating: 4.0, reviews: 80, hasWebsite: false },
    ], ["+13055550199"]);
    expect(plan.counts).toEqual({ accepted: 2, duplicates: 1, suppressed: 1, invalid: 1 });
    expect(plan.targetCrm).toContain("Alpha Vision");
    expect(plan.accepted.every((r) => r.tags.includes("do-not-contact"))).toBe(true);
    expect(plan.workflowsTriggered).toBe(false); expect(plan.messagesSent).toBe(false);
    expect(plan.accepted[0]!.score).toBe(75);
  });

  it("status honesty: USD 0, NO-GO, everything outbound/publish/spend OFF, $500k profit math", () => {
    const s = distributionStatus();
    expect(s.verifiedRevenueUsd).toBe(0); expect(s.production).toBe("NO-GO");
    expect(s.publishingEnabled).toBe(false); expect(s.outboundEnabled).toBe(false);
    expect(s.spendingEnabled).toBe(false);
    expect(s.profitObjective.illustrativeGrossUsd).toBe(769231);
    expect(s.dmLane.blotato).toBe("deferred_by_owner");
  });
});
