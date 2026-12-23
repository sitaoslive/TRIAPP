import { describe, expect, it } from "vitest";
import { routeJarvisMessage, moneyDashboard, batchQuestions,
  CONNECTED_FUNCTIONS, dailyBriefing } from "../src/modules/jarvis/command-center.js";
import { BRAND, SURFACE_RULES, brandScore } from "@triapp/contracts";

describe("jarvis command center + brand system", () => {
  it("routes deterministic / mission / approval, never executes on chat alone", () => {
    expect(routeJarvisMessage("what is our profit?").route).toBe("deterministic");
    expect(routeJarvisMessage("design a new offer for dentists").route)
      .toBe("nexus_mission_for_claude");
    const pub = routeJarvisMessage("publish this post now");
    expect(pub.route).toBe("approval_required");
    expect(pub.executesOnChatTextAlone).toBe(false);
    expect(pub.fakeTyping).toBe(false);
  });
  it("dashboard: verified USD 0, test separated, cap, no sellable funnel", () => {
    const d = moneyDashboard({ testModeCents: 6100 });
    expect(d.verifiedRevenueUsd).toBe(0);
    expect(d.testModeSeparatedUsd).toBe(61);
    expect(d.dailyCapUsd).toBe(5);
    expect(d.funnels.every((f) => !f.sellable)).toBe(true);
    expect(d.productionGo).toBe(false);
  });
  it("question queue: owner-only, dedup, daily cap", () => {
    const q = (id: string, category: string, ownerOnly = true) => ({ id, category,
      why: "w", options: ["a"], recommended: "a", consequenceOfNoAnswer: "wait", ownerOnly });
    const out = batchQuestions([q("1", "kyc"), q("2", "kyc"), q("3", "x", false)]);
    expect(out.digest).toHaveLength(1);
    expect(out.dropped).toHaveLength(2);
    expect(out.spam).toBe(false);
  });
  it("functions fail closed; briefing honest", () => {
    expect(CONNECTED_FUNCTIONS.every((f) => f.failClosed)).toBe(true);
    expect(dailyBriefing("morning").verifiedRevenueUsd).toBe(0);
  });
  it("brand: eclipse social/app, gold commerce, evidence-gated >=92", () => {
    expect(SURFACE_RULES.social.accent).toBe(BRAND.eclipseOrange);
    expect(SURFACE_RULES.commerce.accent).toBe(BRAND.champagneGold);
    const good = brandScore("jarvis", { paletteOnly: true, contrastAa: true,
      accentShare: 0.04, typeScaleOk: true, inspectedArtifact: true, criticalDefects: 0 });
    expect(good.score).toBe(100); expect(good.gate92).toBe(true);
    const uninspected = brandScore("jarvis", { paletteOnly: true, contrastAa: true,
      accentShare: 0.04, typeScaleOk: true, inspectedArtifact: false, criticalDefects: 0 });
    expect(uninspected.gate92).toBe(false);
  });
});
