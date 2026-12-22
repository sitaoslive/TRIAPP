import { describe, expect, it } from "vitest";
import {
  LICENSE_UPSTREAMS,
  OWNER_LICENSE_SIGN_OFF,
  SIGNED_LICENSE_DECISIONS,
  adapterEnablementAllowed,
  assertDataForSeoSpendAllowed,
  assertNoSecretValues,
  authorizeDataForSeoSpend,
  commissioningStatus,
  credentialRotationDue,
  effectiveLicenseState,
  estimateDataForSeoCallUsd,
  evaluateCatalogueLicenseGate,
  licenseSignOffTemplate,
  recordLicenseDecision,
  verifyZeroCopiedUpstreamCode,
  type LicenseDecisionRecord,
} from "../src/modules/ventures/index.js";

const human = {
  approver: "Owner Name",
  actorKind: "human" as const,
  decidedAt: "2026-12-22",
  rationale: "Independent implementation verified; no upstream code copied.",
  counselReviewed: false,
  reviewBy: "2027-06-22",
};

describe("license decisions", () => {
  it("registry: owner sign-off recorded 2026-12-22, permissive recorded", () => {
    expect(LICENSE_UPSTREAMS).toHaveLength(6);
    expect(OWNER_LICENSE_SIGN_OFF).toBe(
      "I sign: AltoRank and Sellbird approved_independent, ACA subscriber/FSL-internal",
    );
    expect(effectiveLicenseState("altorank")).toBe("approved_independent");
    expect(effectiveLicenseState("sellbird")).toBe("approved_independent");
    expect(effectiveLicenseState("aca-platform")).toBe("approved_commercial");
    expect(effectiveLicenseState("reversebusiness")).toBe("approved_independent");
    for (const id of ["altorank", "sellbird", "aca-platform"] as const) {
      const rec = SIGNED_LICENSE_DECISIONS[id]!;
      expect(rec.approver).toBe("owner");
      expect(rec.actorKind).toBe("human");
      expect(rec.decidedAt).toBe("2026-12-22");
      expect(rec.counselReviewed).toBe(false);
      expect(rec.reviewBy).toBe("2027-06-22");
      expect(rec.rationale).toContain(OWNER_LICENSE_SIGN_OFF);
    }
    expect(SIGNED_LICENSE_DECISIONS["aca-platform"]!.rationale).toMatch(/FSL-internal/);
  });

  it("human can record approved_independent for AltoRank/Sellbird", () => {
    for (const id of ["altorank", "sellbird"] as const) {
      const rec = recordLicenseDecision("awaiting_license_review", {
        ...human, upstreamId: id, nextState: "approved_independent",
      });
      expect(rec.state).toBe("approved_independent");
      expect(effectiveLicenseState(id, { [id]: rec })).toBe("approved_independent");
    }
  });

  it("agents cannot self-approve", () => {
    expect(() =>
      recordLicenseDecision("awaiting_license_review", {
        ...human, upstreamId: "altorank", nextState: "approved_independent",
        actorKind: "agent",
      }),
    ).toThrow(/human approver/);
    expect(() =>
      recordLicenseDecision("awaiting_license_review", {
        ...human, upstreamId: "altorank", nextState: "approved_independent",
        approver: "SENTINEL",
      }),
    ).toThrow(/human approver/);
  });

  it("requires rationale, valid dates, future review-by", () => {
    const base = { ...human, upstreamId: "sellbird" as const, nextState: "approved_independent" as const };
    expect(() => recordLicenseDecision("awaiting_license_review", { ...base, rationale: "ok" })).toThrow();
    expect(() => recordLicenseDecision("awaiting_license_review", { ...base, decidedAt: "soon" })).toThrow();
    expect(() => recordLicenseDecision("awaiting_license_review", { ...base, reviewBy: "2026-01-01" })).toThrow();
  });

  it("rejected is terminal without new audit; agpl_service only for AGPL", () => {
    expect(() =>
      recordLicenseDecision("rejected", { ...human, upstreamId: "altorank", nextState: "approved_independent" }),
    ).toThrow(/rejected/);
    expect(() =>
      recordLicenseDecision("awaiting_license_review", {
        ...human, upstreamId: "aca-platform", nextState: "approved_agpl_service",
      }),
    ).toThrow(/AGPL/);
  });

  it("SENTINEL gate reflects signed state; explicit unapproved record still blocks", () => {
    // Signed approved_independent: independent-mode service allowed by default.
    expect(evaluateCatalogueLicenseGate("growth-seo-audit", "altorank").allowed).toBe(true);
    const awaiting: LicenseDecisionRecord = {
      upstreamId: "altorank", state: "awaiting_license_review", approver: "owner",
      actorKind: "human", decidedAt: "2026-12-22", rationale: "pending review",
      counselReviewed: false, reviewBy: "2027-06-22",
    };
    const blocked = evaluateCatalogueLicenseGate("growth-seo-audit", "altorank", { altorank: awaiting });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons.join(" ")).toMatch(/SENTINEL block/);
    // Non-upstream-powered service needs no gate.
    expect(evaluateCatalogueLicenseGate("growth-business-diagnostic", "altorank").allowed).toBe(true);
  });

  it("adapter enablement: signed independent only; upstream AGPL modes stay disabled", () => {
    expect(adapterEnablementAllowed("altorank", "independent").allowed).toBe(true);
    expect(adapterEnablementAllowed("sellbird", "independent").allowed).toBe(true);
    for (const id of ["altorank", "sellbird"] as const) {
      expect(adapterEnablementAllowed(id, "agpl_service").allowed).toBe(false);
      expect(adapterEnablementAllowed(id, "commercial_api").allowed).toBe(false);
    }
    expect(adapterEnablementAllowed("aca-platform", "commercial_api").allowed).toBe(true);
    expect(adapterEnablementAllowed("aca-platform", "independent").allowed).toBe(false);
  });

  it("zero-copied-code scan flags markers, passes clean sources", () => {
    expect(verifyZeroCopiedUpstreamCode([{ path: "a.ts", content: "export const x = 1;" }]).clean).toBe(true);
    const dirty = verifyZeroCopiedUpstreamCode([
      { path: "b.ts", content: 'import x from "altorank";' },
    ]);
    expect(dirty.clean).toBe(false);
    expect(dirty.findings).toHaveLength(1);
  });

  it("sign-off template carries recommendation and not-legal-advice notice", () => {
    const t = licenseSignOffTemplate("sellbird");
    expect(t.recommendedDecision).toBe("approved_independent");
    expect(t.decision).toBeNull();
    expect(t.notice).toMatch(/not legal advice/);
  });
});

describe("credential commissioning", () => {
  it("unconfigured: fail-closed, zero network, nothing ready", () => {
    const s = commissioningStatus({});
    expect(s.anyReady).toBe(false);
    expect(s.networkCallsMade).toBe(0);
    for (const p of s.providers) {
      expect(p.ready).toBe(false);
      expect(p.outboundEnabled).toBe(false);
      expect(p.blockers.length).toBeGreaterThan(0);
    }
  });

  it("ACA mocked credentials: ready but outbound still disabled", () => {
    const s = commissioningStatus({
      ACA_ENABLED: true,
      ACA_MCP_URL: "https://mcp.example.invalid/mcp",
      ACA_WORKSPACE_ID: "ws-test",
      ACA_OUTBOUND_ENABLED: true,
    });
    const aca = s.providers.find((p) => p.provider === "aca")!;
    expect(aca.ready).toBe(true);
    expect(aca.authMode).toBe("mcp_oauth_preferred");
    expect(aca.outboundEnabled).toBe(false);
  });

  it("DataForSEO caps default 0 = blocked even with credentials", () => {
    const env = { DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret-value-123" };
    const s = commissioningStatus(env);
    expect(s.providers.find((p) => p.provider === "dataforseo")!.ready).toBe(false);
    expect(authorizeDataForSeoSpend(env, 0.004, 0, 0).allowed).toBe(false);
    expect(() => assertDataForSeoSpendAllowed(env, 0.004, 0, 0)).toThrow(/blocked/);
  });

  it("DataForSEO spend authorized only within both caps", () => {
    const env = {
      DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret-value-123",
      DATAFORSEO_DAILY_CAP_USD: 1, DATAFORSEO_MONTHLY_CAP_USD: 5,
    };
    expect(authorizeDataForSeoSpend(env, 0.09, 0.5, 2).allowed).toBe(true);
    expect(authorizeDataForSeoSpend(env, 0.09, 0.99, 2).allowed).toBe(false);
    expect(authorizeDataForSeoSpend(env, 0.09, 0, 4.99).allowed).toBe(false);
    expect(estimateDataForSeoCallUsd("serpLiveFirstSerp", 10)).toBe(0.04);
    expect(estimateDataForSeoCallUsd("keywordsLiveTask")).toBe(0.09);
  });

  it("GSC readonly service account readiness", () => {
    const s = commissioningStatus({
      GSC_ENABLED: true,
      GSC_PROPERTY: "sc-domain:example.invalid",
      GSC_SERVICE_ACCOUNT_EMAIL: "svc@example.invalid",
      GSC_SERVICE_ACCOUNT_PRIVATE_KEY: "gsc-private-key-material-test",
    });
    const gsc = s.providers.find((p) => p.provider === "gsc")!;
    expect(gsc.ready).toBe(true);
    expect(gsc.authMode).toBe("service_account_webmasters_readonly");
  });

  it("secrets never echoed in status; guard catches leaks", () => {
    const env = {
      ACA_ENABLED: true, ACA_API_KEY: "aca_secretvalue999", ACA_WORKSPACE_ID: "ws",
      DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "dfs-password-777",
      GSC_ENABLED: true, GSC_PROPERTY: "p", GSC_SERVICE_ACCOUNT_EMAIL: "e",
      GSC_SERVICE_ACCOUNT_PRIVATE_KEY: "gsc-key-material-555",
    };
    const serialized = JSON.stringify(commissioningStatus(env));
    for (const secret of ["aca_secretvalue999", "dfs-password-777", "gsc-key-material-555"]) {
      expect(serialized).not.toContain(secret);
    }
    expect(() => assertNoSecretValues(serialized, env)).not.toThrow();
    expect(() => assertNoSecretValues(`leak dfs-password-777`, env)).toThrow(/Secret value/);
  });

  it("rotation due from metadata only", () => {
    const meta = {
      provider: "aca" as const, storedAt: "2026-12-22",
      expiresAt: null, rotateBy: "2027-03-22",
    };
    expect(credentialRotationDue(meta, "2027-01-01")).toBe(false);
    expect(credentialRotationDue(meta, "2027-03-22")).toBe(true);
    expect(credentialRotationDue({ ...meta, expiresAt: "2027-02-01" }, "2027-02-02")).toBe(true);
  });
});
