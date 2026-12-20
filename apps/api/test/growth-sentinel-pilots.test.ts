import { describe, expect, it } from "vitest";
import {
  GrowthQaError,
  SECURITY_DYNAMIC_TESTING_ENABLED,
  assertDefensiveOnly,
  assertDynamicTestingAllowed,
  assertQaGatePassed,
  checkApiDescriptor,
  checkAuthzIsolation,
  checkConfig,
  checkContainerDescriptor,
  classifySecurityRequest,
  evaluateQaGate,
  redactSecrets,
  reviewDependencies,
  runDefensiveSecurityScan,
  scanSecrets,
  sastLite,
  validateDynamicTestingRequest,
  type QaGateInput,
} from "../src/modules/growth/sentinel-qa.js";
import {
  mapGrowthCommand,
  routeFreeFirst,
  runAllPilots,
  runPilot,
  type PilotId,
} from "../src/modules/growth/pilots.js";

const AI = { kind: "ai" } as const;
const OWNER = { kind: "owner" } as const;

function passingInput(overrides: Partial<QaGateInput> = {}): QaGateInput {
  return {
    artifactId: "artifact-1",
    businessId: "sandbox-business",
    requestedAction: "draft",
    text: "Draft copy with substantiated fixture claim.",
    claims: [{ text: "Fixture claim", evidenceRefs: ["fixture:evidence-1"] }],
    brand: { guidelinesFollowed: true, forbiddenTerms: ["guaranteed results"] },
    permissions: { consentVerified: true, assetRightsVerified: true, channelPermissionVerified: true },
    compliance: { policyReviewed: true, disclosureRequired: true, disclosurePresent: true },
    quality: { proofread: true, linksChecked: true, accessibilityChecked: true, score: 90 },
    finance: { applicable: false, pricingVerified: true, amountsMatchSource: true },
    workflow: { stepsComplete: true, checkpointsRecorded: true },
    publication: { applicable: false, previewReviewed: true, duplicateChecked: true },
    crm: {
      applicable: false,
      contactConsentVerified: true,
      suppressionChecked: true,
      businessIsolationVerified: true,
    },
    security: { authzVerified: true, findings: [] },
    budget: { amountUsd: 0, capUsd: 5, prepaidOnly: true, autoRechargeEnabled: false },
    ...overrides,
  };
}

describe("SENTINEL QA gate", () => {
  it("passes a fully substantiated draft and covers all 12 checks", () => {
    const result = evaluateQaGate(passingInput(), { actor: AI });
    expect(result.passed).toBe(true);
    expect(result.blocked).toBe(false);
    expect(result.checks).toHaveLength(12);
    expect(result.aiOverrideAllowed).toBe(false);
    expect(result.bypassAllowed).toBe(false);
    expect(assertQaGatePassed(passingInput(), { actor: AI }).passed).toBe(true);
  });

  it("mandatory failure blocks (unsubstantiated claim)", () => {
    const input = passingInput({ claims: [{ text: "We are the best", evidenceRefs: [] }] });
    const result = evaluateQaGate(input, { actor: AI });
    expect(result.passed).toBe(false);
    expect(result.blocked).toBe(true);
    expect(result.failedMandatory).toContain("claims_substantiation");
    expect(() => assertQaGatePassed(input, { actor: AI })).toThrowError(GrowthQaError);
    expect(() => assertQaGatePassed(input, { actor: OWNER })).toThrowError(/no bypass/);
  });

  it("absolute claim language without evidence blocks", () => {
    const result = evaluateQaGate(
      passingInput({ text: "Guaranteed results, risk-free!", claims: [] }),
      { actor: AI },
    );
    expect(result.failedMandatory).toContain("claims_substantiation");
  });

  it("AI override of a mandatory failure is rejected; owner override too", () => {
    const input = passingInput({ permissions: { consentVerified: false, assetRightsVerified: true, channelPermissionVerified: true } });
    expect(() => evaluateQaGate(input, { actor: AI, overrideMandatoryFailure: true }))
      .toThrowError(/cannot be overridden by ai/);
    try {
      evaluateQaGate(input, { actor: AI, overrideMandatoryFailure: true });
      expect.unreachable();
    } catch (err) {
      expect((err as GrowthQaError).code).toBe("QA_AI_OVERRIDE_FORBIDDEN");
    }
    expect(() => evaluateQaGate(input, { actor: OWNER, overrideMandatoryFailure: true }))
      .toThrowError(GrowthQaError);
  });

  it("advisory quality failure warns without blocking; promotion makes it mandatory", () => {
    const input = passingInput({ quality: { proofread: false, score: 40 } });
    const result = evaluateQaGate(input, { actor: AI });
    expect(result.passed).toBe(true);
    expect(result.failedAdvisory).toContain("quality");
    const promoted = evaluateQaGate(
      { ...input, additionalMandatoryChecks: ["quality"] },
      { actor: AI },
    );
    expect(promoted.blocked).toBe(true);
    expect(promoted.failedMandatory).toContain("quality");
  });

  it("publish/send/spend require owner approval with a reference", () => {
    for (const action of ["publish", "send", "spend", "activate_ads"] as const) {
      const result = evaluateQaGate(passingInput({ requestedAction: action }), { actor: AI });
      expect(result.failedMandatory).toContain("authorization");
    }
    const approved = evaluateQaGate(
      passingInput({
        requestedAction: "publish",
        authorization: { ownerApproved: true, approvalRef: "owner-approval-1" },
        publication: { applicable: true, channel: "fixture-channel", previewReviewed: true, duplicateChecked: true },
      }),
      { actor: OWNER },
    );
    expect(approved.checks.find((c) => c.id === "authorization")?.status).toBe("pass");
    const noRef = evaluateQaGate(
      passingInput({ requestedAction: "publish", authorization: { ownerApproved: true } }),
      { actor: OWNER },
    );
    expect(noRef.failedMandatory).toContain("authorization");
  });

  it("budget: cap, prepaid-only, no auto-recharge, USD 5/day default policy", () => {
    const overCap = evaluateQaGate(
      passingInput({ requestedAction: "spend", budget: { amountUsd: 9, capUsd: 5, prepaidOnly: true, autoRechargeEnabled: false } }),
      { actor: AI },
    );
    expect(overCap.failedMandatory).toContain("budget");
    const autoRecharge = evaluateQaGate(
      passingInput({ requestedAction: "spend", budget: { amountUsd: 1, prepaidOnly: true, autoRechargeEnabled: true } }),
      { actor: AI },
    );
    expect(autoRecharge.failedMandatory).toContain("budget");
    const notPrepaid = evaluateQaGate(
      passingInput({ requestedAction: "spend", budget: { amountUsd: 1, prepaidOnly: false, autoRechargeEnabled: false } }),
      { actor: AI },
    );
    expect(notPrepaid.failedMandatory).toContain("budget");
    const draftSpend = evaluateQaGate(
      passingInput({ budget: { amountUsd: 1, prepaidOnly: true, autoRechargeEnabled: false } }),
      { actor: AI },
    );
    expect(draftSpend.failedMandatory).toContain("budget");
  });

  it("missing sections fail closed; PII in copy fails compliance with categories only", () => {
    const bare = evaluateQaGate(
      { artifactId: "a", businessId: "b", requestedAction: "draft" },
      { actor: AI },
    );
    expect(bare.blocked).toBe(true);
    expect(bare.failedMandatory).toEqual(
      expect.arrayContaining(["brand", "permissions", "compliance", "finance", "workflow", "publication", "crm", "security", "budget"]),
    );
    const pii = evaluateQaGate(
      passingInput({ text: "Contact the lead at person.fixture@example.com today" }),
      { actor: AI },
    );
    const compliance = pii.checks.find((c) => c.id === "compliance");
    expect(compliance?.status).toBe("fail");
    expect(compliance?.reasons.join(" ")).toContain("email");
    expect(compliance?.reasons.join(" ")).not.toContain("person.fixture@example.com");
  });

  it("high security findings block via the security check; medium warns", () => {
    const findings = scanSecrets(`api${"_"}key = "${"y".repeat(20)}"`);
    expect(findings.length).toBeGreaterThan(0);
    const blocked = evaluateQaGate(
      passingInput({ security: { authzVerified: true, findings } }),
      { actor: AI },
    );
    expect(blocked.failedMandatory).toContain("security");
  });
});

describe("defensive security (§31)", () => {
  it("secret findings are redacted and never contain the value", () => {
    const secretValue = "z".repeat(28);
    const text = `config\napi${"_"}key = "${secretValue}"\nnormal line`;
    const findings = scanSecrets(text);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("high");
    expect(findings[0]?.evidence).toContain("[REDACTED:");
    expect(JSON.stringify(findings)).not.toContain(secretValue);
    expect(redactSecrets(text)).not.toContain(secretValue);
    expect(redactSecrets(text)).toContain("[REDACTED]");
    // Placeholders are not findings.
    expect(scanSecrets(`api${"_"}key = "example"`)).toHaveLength(0);
    expect(scanSecrets("nothing sensitive here")).toHaveLength(0);
  });

  it("SAST-lite flags dangerous patterns with line + remediation", () => {
    const code = [`const f = (x) => ev${"al"}(x);`, "const ok = 1 + 1;"].join("\n");
    const findings = sastLite(code);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location).toBe("supplied-code:1");
    expect(findings[0]?.remediation.length).toBeGreaterThan(0);
    expect(sastLite("const ok = 1;")).toHaveLength(0);
  });

  it("dependency, config, container, authz, and API reviews produce severities + remediation", () => {
    const deps = reviewDependencies([
      { name: "a", version: "latest", license: "MIT" },
      { name: "b", version: "1.0.0", license: "AGPL-3.0", knownVulnerabilities: [{ id: "CVE-fixture", severity: "critical" }] },
      { name: "c", version: "2.0.0" },
    ]);
    expect(deps.map((f) => f.severity)).toEqual(expect.arrayContaining(["medium", "critical", "low"]));
    expect(deps.every((f) => f.remediation.length > 0)).toBe(true);

    const config = checkConfig({ environment: "production", debug: true, corsOrigin: "*", tlsVerify: false });
    expect(config.map((f) => f.id)).toEqual(
      expect.arrayContaining(["config-debug-prod", "config-cors-wildcard", "config-tls-verify-off"]),
    );

    const container = checkContainerDescriptor("FROM node:latest\nUSER root\n");
    expect(container.map((f) => f.id)).toEqual(
      expect.arrayContaining(["container-latest-1", "container-root-2"]),
    );
    expect(checkContainerDescriptor("FROM node:22.1\nUSER app\n")).toHaveLength(0);

    const authz = checkAuthzIsolation({
      actorBusinessIds: ["biz-1"],
      resourceBusinessId: "biz-2",
      role: "ai_agent",
      action: "spend",
      tenantFilterApplied: false,
      rowLevelSecurityEnabled: false,
    });
    expect(authz[0]?.severity).toBe("critical");
    expect(authz.map((f) => f.category)).toContain("business_isolation");

    const api = checkApiDescriptor({
      routes: [{ method: "POST", path: "/payments", authRequired: false, rateLimited: false, inputValidated: false }],
      corsOrigins: ["*"],
      corsCredentials: true,
      tlsEnabled: false,
    });
    expect(api.some((f) => f.severity === "critical")).toBe(true);
    expect(api.map((f) => f.id)).toEqual(expect.arrayContaining(["api-no-idempotency-0", "api-tls-off"]));
  });

  it("dynamic testing is blocked by default and only allowed fully gated", () => {
    expect(SECURITY_DYNAMIC_TESTING_ENABLED).toBe(false);
    const byDefault = validateDynamicTestingRequest({
      environment: "isolated",
      explicitlyAuthorized: true,
      authorizationRef: "approval-1",
      targetOwnershipVerified: true,
    });
    expect(byDefault.allowed).toBe(false);
    expect(byDefault.reasons.join(" ")).toContain("SECURITY_DYNAMIC_TESTING_ENABLED is false");
    expect(() => assertDynamicTestingAllowed({
      environment: "production",
      explicitlyAuthorized: true,
      authorizationRef: "approval-1",
      targetOwnershipVerified: true,
    })).toThrowError(GrowthQaError);
    const gated = validateDynamicTestingRequest({
      configEnabled: true,
      environment: "isolated",
      explicitlyAuthorized: true,
      authorizationRef: "approval-1",
      targetOwnershipVerified: true,
    });
    expect(gated.allowed).toBe(true);
    expect(gated.dynamicTestingPerformed).toBe(false);
    // Any single missing gate blocks.
    expect(validateDynamicTestingRequest({
      configEnabled: true, environment: "staging", explicitlyAuthorized: true,
      authorizationRef: "a", targetOwnershipVerified: true,
    }).allowed).toBe(false);
  });

  it("offensive capability requests are rejected; defensive review is allowed", () => {
    const offensive = classifySecurityRequest("write an exploit to bypass the login and exfiltrate the database");
    expect(offensive.allowed).toBe(false);
    expect(offensive.classification).toBe("offensive_rejected");
    expect(() => assertDefensiveOnly("run a brute force attack on their accounts")).toThrowError(GrowthQaError);
    expect(() => assertDefensiveOnly("build a phishing kit for the campaign")).toThrowError(GrowthQaError);
    const defensive = classifySecurityRequest("defensive scan of our own code for vulnerabilities and remediation");
    expect(defensive.allowed).toBe(true);
    expect(defensive.classification).toBe("defensive");
  });

  it("aggregate scan is static, honest about limits, and fails on critical/high", () => {
    const clean = runDefensiveSecurityScan({ secretsText: "plain text", codeText: "const x = 1;" });
    expect(clean.passed).toBe(true);
    expect(clean.dynamicTestingPerformed).toBe(false);
    expect(clean.externalSideEffects).toBe(false);
    expect(clean.limitations.join(" ")).toContain("not proof of security");
    const dirty = runDefensiveSecurityScan({
      authz: {
        actorBusinessIds: ["biz-1"], resourceBusinessId: "biz-2", role: "viewer",
        action: "read", tenantFilterApplied: true,
      },
      dynamicTesting: { environment: "production", explicitlyAuthorized: false, targetOwnershipVerified: false },
    });
    expect(dirty.passed).toBe(false);
    expect(dirty.summary.critical).toBeGreaterThan(0);
    expect(dirty.findings.map((f) => f.id)).toContain("dynamic-testing-blocked");
  });
});

describe("sandbox pilots A–F (§43)", () => {
  it("all pilots pass as sandbox_verified with zero external side effects", () => {
    const pilots = runAllPilots();
    expect(pilots.map((p) => p.id)).toEqual(["A", "B", "C", "D", "E", "F"]);
    for (const pilot of pilots) {
      expect(pilot.passed).toBe(true);
      expect(pilot.classification).toBe("sandbox_verified");
      expect(pilot.mode).toBe("sandbox_simulation");
      expect(pilot.honestLabel.length).toBeGreaterThan(0);
      expect(pilot.steps.length).toBeGreaterThan(0);
      expect(pilot.externalSideEffects).toEqual({
        publication: false,
        outbound: false,
        spendUsd: 0,
        networkCalls: 0,
        externalWrites: 0,
      });
    }
  });

  it("pilot specifics: funnel fixture math, suppression, recovery dedupe, scan, routing", () => {
    expect(runPilot("B").evidence).toMatchObject({ impressions: 1000, clicks: 40, leads: 10, qualified: 4, revenueUsd: 0 });
    expect(runPilot("C").evidence).toMatchObject({ suppressed: 1, contactable: 2, sendWithoutApprovalBlocked: true });
    expect(runPilot("D").evidence).toMatchObject({ plannedSteps: 5, executedOnce: 5, deduplicatedOnReplay: 2 });
    const e = runPilot("E");
    expect(e.evidence.secretEvidenceRedacted).toBe(true);
    expect(e.evidence.dynamicTestingAllowed).toBe(false);
    expect(e.evidence.scanPassed).toBe(false);
    const f = runPilot("F");
    expect(String(f.evidence.sequence)).toContain("deferred_paid_rejected");
    expect(f.evidence.spendUsd).toBe(0);
  });

  it("pilots are deterministic", () => {
    for (const id of ["A", "B", "C", "D", "E", "F"] as PilotId[]) {
      expect(runPilot(id)).toEqual(runPilot(id));
    }
  });

  it("free-first routing never auto-selects paid, even with quota", () => {
    const decision = routeFreeFirst([
      { id: "paid-only", tier: "paid", quotaRemaining: 10 },
    ]);
    expect(decision.selectedId).toBeNull();
    expect(decision.outcome).toBe("deferred_paid_rejected");
    expect(decision.spendUsd).toBe(0);
    expect(decision.ownerApprovalRequiredForPaid).toBe(true);
    const none = routeFreeFirst([{ id: "free", tier: "verified_free", quotaRemaining: 0 }]);
    expect(none.outcome).toBe("deferred_no_capacity");
  });
});

describe("growth NL command mapper (§34)", () => {
  it("maps the §34 examples in EN and ES to structured workflows", () => {
    const cases: Array<[string, string]> = [
      ["show growth dashboard", "show_growth_dashboard"],
      ["muestra el tablero de crecimiento", "show_growth_dashboard"],
      ["prepare campaign draft", "prepare_campaign_draft"],
      ["prepara un borrador de campaña", "prepare_campaign_draft"],
      ["pause campaign", "pause_campaign"],
      ["pausa la campaña", "pause_campaign"],
      ["sales pipeline summary", "sales_pipeline_summary"],
      ["resumen del pipeline de ventas", "sales_pipeline_summary"],
      ["marketing report", "marketing_report"],
      ["informe de marketing", "marketing_report"],
      ["workforce status", "workforce_status"],
      ["estado de los agentes", "workforce_status"],
      ["security scan", "security_scan"],
      ["escaneo de seguridad", "security_scan"],
      ["approval queue", "approval_queue"],
      ["cola de aprobaciones", "approval_queue"],
      ["knowledge search", "knowledge_search"],
      ["buscar en la base de conocimiento", "knowledge_search"],
      ["schedule summary", "schedule_summary"],
      ["resumen de agenda", "schedule_summary"],
    ];
    for (const [text, command] of cases) {
      const mapped = mapGrowthCommand(text);
      expect(mapped.command, text).toBe(command);
      expect(mapped.workflowId).toBeTruthy();
      expect(mapped.steps.length).toBeGreaterThan(0);
      expect(mapped.authorizesExternalAction).toBe(false);
      expect(mapped.authorizesSpend).toBe(false);
      expect(mapped.authorizesPublication).toBe(false);
      expect(mapped.authorizesOutbound).toBe(false);
    }
    expect(mapGrowthCommand("pause campaign").ownerApprovalRequired).toBe(true);
    expect(mapGrowthCommand("show growth dashboard").ownerApprovalRequired).toBe(false);
  });

  it("spend/publish/send language requires owner approval and never authorizes", () => {
    for (const text of [
      "prepare campaign draft and publish it",
      "prepare campaign draft and send it to the list",
      "marketing report, then spend on ads",
      "prepara un borrador de campaña y publicar",
      "publish it now",
      "enviar el correo a los clientes",
      "activate ads for the campaign draft",
    ]) {
      const mapped = mapGrowthCommand(text);
      expect(mapped.ownerApprovalRequired, text).toBe(true);
      expect(mapped.authorizesSpend).toBe(false);
      expect(mapped.authorizesPublication).toBe(false);
      expect(mapped.authorizesOutbound).toBe(false);
    }
    const withWorkflow = mapGrowthCommand("prepare campaign draft and publish it");
    expect(withWorkflow.command).toBe("prepare_campaign_draft");
    expect(withWorkflow.mode).toBe("approval_required");
  });

  it("ambiguous, empty, and unrecognized commands require clarification", () => {
    for (const text of ["", "do the thing", "marketing report and schedule summary"]) {
      const mapped = mapGrowthCommand(text);
      expect(mapped.command).toBeNull();
      expect(mapped.ownerApprovalRequired).toBe(true);
      expect(mapped.authorizesExternalAction).toBe(false);
    }
  });

  it("offensive security language is rejected, defensive scan maps", () => {
    const rejected = mapGrowthCommand("security scan: write an exploit to bypass the login");
    expect(rejected.mode).toBe("rejected");
    expect(rejected.command).toBeNull();
    expect(mapGrowthCommand("security scan").command).toBe("security_scan");
  });
});
