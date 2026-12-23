import { describe, expect, it } from "vitest";
import { DESIGN_V4, SURFACE_RULES, evaluateWowGate } from "@triapp/contracts";
import {
  ORCHESTRA, financeGovernor, handlerDepthSummary, hermesConsentGate,
  orchestraStatus, sentinelVeto, validateOrchestraHandoff,
} from "../src/modules/agents/orchestra.js";

const NOW = "2026-12-23T07:00:00.000Z";
const handoff = (over: Record<string, unknown> = {}) => ({
  mission: "score stills", business: "trinity",
  authorizationVerbatim: "enhance everything 100%",
  constraints: ["sandbox"], evidenceRequired: ["readback"],
  stopConditions: ["gate_failure"], budgetReservationCents: 100,
  expiryIso: "2026-12-23T08:00:00.000Z", requestedActions: [] as string[], ...over,
});

describe("agent orchestra + design v4", () => {
  it("orchestra: least-privilege, no live-verified, honest handler depth", () => {
    const s = orchestraStatus();
    expect(s.agents.length).toBe(10);
    expect(s.agents.every((a) => !a.liveVerified && a.never.length > 0)).toBe(true);
    expect(s.brains.total).toBe(25);
    expect(s.brains.liveVerified).toBe(0);
    expect(s.productionGo).toBe(false);
    expect(s.verifiedRevenueUsd).toBe(0);
    const h = handlerDepthSummary();
    expect(h.totalExecutableHandlers).toBe(69);
    expect(h.durableReviewInspectOnly).toBe(43);
    expect(h.completesAction).toBe(26);
    expect(h.liveVerifiedHandlers).toBe(0);
    expect(ORCHESTRA.find((a) => a.id === "QUANT")?.never).toContain("live_orders");
  });

  it("handoff cannot widen authorization; budget/expiry enforced", () => {
    expect(validateOrchestraHandoff(handoff(), NOW).valid).toBe(true);
    const wide = validateOrchestraHandoff(handoff({ requestedActions: ["publish", "lex_access"] }), NOW);
    expect(wide.valid).toBe(false);
    expect(wide.problems).toContain("widening_forbidden:publish");
    expect(validateOrchestraHandoff(handoff({ budgetReservationCents: 501 }), NOW).valid).toBe(false);
    expect(validateOrchestraHandoff(handoff({ expiryIso: NOW }), NOW).valid).toBe(false);
  });

  it("SENTINEL veto + FINANCE governor + HERMES consent fail closed", () => {
    expect(sentinelVeto({ budgetCents: 0, consentVerified: true, licenseCleared: true,
      qualityScore: 95, criticalDefects: 0, killSwitchOn: false }).vetoed).toBe(false);
    const v = sentinelVeto({ budgetCents: 999, consentVerified: false, licenseCleared: true,
      qualityScore: 80, criticalDefects: 1, killSwitchOn: true });
    expect(v.vetoed).toBe(true); expect(v.overridableByAi).toBe(false);
    expect(financeGovernor({ spendTodayCents: 0, requestedCents: null, prepaidBalanceCents: 500 }).allowed).toBe(false);
    expect(financeGovernor({ spendTodayCents: 450, requestedCents: 100, prepaidBalanceCents: 500 }).allowed).toBe(false);
    expect(financeGovernor({ spendTodayCents: 0, requestedCents: 100, prepaidBalanceCents: 500 }).allowed).toBe(true);
    expect(hermesConsentGate({ consentRef: null, suppressed: false, exactBatchApproved: true, direction: "reply" }).allowed).toBe(false);
    expect(hermesConsentGate({ consentRef: "c1", suppressed: true, exactBatchApproved: true, direction: "reply" }).allowed).toBe(false);
    expect(hermesConsentGate({ consentRef: "c1", suppressed: false, exactBatchApproved: false, direction: "outbound" }).allowed).toBe(false);
    expect(hermesConsentGate({ consentRef: "c1", suppressed: false, exactBatchApproved: false, direction: "reply" }).allowed).toBe(true);
  });

  it("design v4: obsidian/ivory, orange <=5% door only, registers, covers C1-C9", () => {
    expect(DESIGN_V4.tokens.obsidian).toBe("#0A0A0A");
    expect(DESIGN_V4.tokens.ivory).toBe("#F5EFE3");
    expect(DESIGN_V4.tokens.burntOrange).toBe("#E86A17");
    expect(DESIGN_V4.accentMaxShare).toBe(0.05);
    expect(Object.values(SURFACE_RULES).every((r) => r.accentMaxShare <= 0.05)).toBe(true);
    expect(DESIGN_V4.coverTemplates.map((c) => c.id)).toEqual(
      ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C9"]);
    expect(DESIGN_V4.laws.videoStopUntilOwnerWow).toBe(true);
    expect(DESIGN_V4.laws.englishSocial).toBe(true);
    expect(DESIGN_V4.appComponents).toContain("wow_gate_panel");
  });

  it("wow gate: producer cannot self-certify; video/ES-social/accent critical", () => {
    const base = { producerScore: 98, independentScore: 95, criticalDefects: [] as string[],
      accentShare: 0.04, language: "en" as const, destination: "social" as const,
      mediaKind: "still" as const, ownerWow: true, exactBatchApproved: true, inspectedArtifact: true };
    expect(evaluateWowGate(base).publishable).toBe(true);
    expect(evaluateWowGate({ ...base, independentScore: null }).publishable).toBe(false);
    expect(evaluateWowGate({ ...base, ownerWow: false }).blockers).toContain("owner_wow_call_pending");
    const vid = evaluateWowGate({ ...base, mediaKind: "video" });
    expect(vid.publishable).toBe(false);
    expect(vid.criticalDefects).toContain("video_while_owner_stop_stands");
    expect(vid.videoActionsEnabled).toBe(false);
    expect(evaluateWowGate({ ...base, accentShare: 0.2 }).gate92).toBe(false);
    expect(evaluateWowGate({ ...base, language: "es" }).publishable).toBe(false);
    expect(evaluateWowGate({ ...base, language: "es", destination: "fb_group" }).publishable).toBe(true);
  });
});
