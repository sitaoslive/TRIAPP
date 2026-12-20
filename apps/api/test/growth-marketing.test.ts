import { describe, expect, it } from "vitest";
import { PolicyBlockedError, ValidationError } from "../src/errors/app-error.js";
import {
  GrowthExperimentRegistry,
  GROWTH_WORKFLOW_TEMPLATES,
  GrowthFinance,
  MARKETING_WORKFLOW_STAGES,
  MarketingAnalytics,
  MarketingContextRegistry,
  MarketingWorkflowEngine,
  assertCroChecklist,
  assertIncomeBasis,
  assertMarketingClaim,
  assertTemplateTacticAllowed,
  buildRevenueForecast,
  customerAcquisitionCostMinor,
  getGrowthTemplate,
  getMarketingChannel,
  isExternalPublicationEnabled,
  listMarketingChannels,
  marginBps,
  requiredSampleSizePerVariant,
  validateCroChecklist,
  validateMarketingCopy,
  validateTemplateTactic,
  type CroChecklistInput,
  type RegisterMarketingContextInput,
} from "../src/modules/growth/marketing.js";
import {
  fixedClock,
  sequentialIdGenerator,
} from "../src/modules/revenue-engine/types.js";

const clock = fixedClock("2026-12-20T12:00:00Z");
const WS = "ws-1";

function contextInput(businessId: string): RegisterMarketingContextInput {
  return {
    workspaceId: WS,
    businessId,
    brandId: "TRINITY_DIGITAL",
    positioning: "Practical printable planners for busy professionals",
    audience: { description: "Professionals who plan on paper", segments: ["freelancers"] },
    offer: {
      name: "Planner Bundle",
      description: "Printable weekly and monthly planner layouts",
      priceMinor: 1900,
      currency: "USD",
    },
    voice: { tone: "warm and direct", doNotSay: ["hype"] },
    claims: [{ text: "Includes 40 printable templates", substantiationRefs: ["product:spec-v1"] }],
    prohibitedClaims: ["guaranteed productivity"],
  };
}

function makeRegistry(): MarketingContextRegistry {
  return new MarketingContextRegistry({ clock, ids: sequentialIdGenerator() });
}

describe("G4 claim/copy validators", () => {
  it("rejects guaranteed-return advertising in English and Spanish", () => {
    expect(validateMarketingCopy("Guaranteed returns every month!").ok).toBe(false);
    expect(validateMarketingCopy("Risk-free profit with our bot").violations[0]?.code).toBe(
      "guaranteed_return_claim",
    );
    expect(validateMarketingCopy("Ganancias garantizadas sin esfuerzo").ok).toBe(false);
    expect(validateMarketingCopy("Inversión sin riesgo para ti").ok).toBe(false);
    expect(() =>
      assertMarketingClaim({
        text: "Guaranteed income of $1,000/month",
        substantiationRefs: ["some:evidence"],
      }),
    ).toThrow(ValidationError);
  });

  it("requires substantiation for claims and accepts substantiated honest claims", () => {
    expect(() => assertMarketingClaim({ text: "Includes 40 templates" })).toThrow(
      /unsubstantiated_claim/,
    );
    expect(() =>
      assertMarketingClaim({
        text: "Includes 40 templates",
        substantiationRefs: ["product:spec-v1"],
      }),
    ).not.toThrow();
  });

  it("rejects fake-review and rank-manipulation tactics", () => {
    expect(validateMarketingCopy("Buy fake reviews to boost the book").violations[0]?.code).toBe(
      "fake_review_tactic",
    );
    expect(validateMarketingCopy("Incentivized reviews campaign").ok).toBe(false);
    expect(validateMarketingCopy("Keyword stuffing plus click farm traffic").violations[0]?.code).toBe(
      "rank_manipulation_tactic",
    );
    expect(validateMarketingCopy("Comprar reseñas para el libro").ok).toBe(false);
  });

  it("rejects deceptive urgency/scarcity without evidence, allows with evidence", () => {
    expect(validateMarketingCopy("Last chance! Only 3 left!").ok).toBe(false);
    expect(
      validateMarketingCopy("Only 3 left at this price", {
        evidenceRefs: ["inventory:snapshot-2026-12-20"],
      }).ok,
    ).toBe(true);
  });

  it("quant-limited copy also rejects performance advertising", () => {
    const text = "Our strategy earns 20 percent monthly returns";
    expect(validateMarketingCopy(text).ok).toBe(true);
    const limited = validateMarketingCopy(text, { quantLimited: true });
    expect(limited.ok).toBe(false);
    expect(limited.violations[0]?.code).toBe("performance_claim_quant_limited");
  });
});

describe("G4 CRO checklist validator", () => {
  const clean: CroChecklistInput = {
    totalPriceShownUpfront: true,
    hiddenFees: false,
    consent: { preCheckedBoxes: false, explicitOptIn: true },
    cancellation: { selfServe: true, steps: 2 },
    declineCopy: ["No thanks"],
    disguisedAds: false,
    forcedContinuity: false,
    baitAndSwitch: false,
  };

  it("passes a clean checklist", () => {
    expect(validateCroChecklist(clean).ok).toBe(true);
    expect(() => assertCroChecklist(clean)).not.toThrow();
  });

  it("rejects deceptive urgency (fake countdown / unevidenced urgency claim)", () => {
    const fakeTimer = validateCroChecklist({
      ...clean,
      countdownTimer: { present: true },
    });
    expect(fakeTimer.ok).toBe(false);
    expect(fakeTimer.violations.some((v) => v.code === "deceptive_urgency")).toBe(true);
    const urgency = validateCroChecklist({
      ...clean,
      urgencyClaims: [{ text: "Offer ends tonight!" }],
    });
    expect(urgency.ok).toBe(false);
    const evidenced = validateCroChecklist({
      ...clean,
      urgencyClaims: [{ text: "Offer ends tonight!", evidenceRef: "promo:ends-2026-12-20" }],
      countdownTimer: { present: true, realDeadlineEvidenceRef: "promo:ends-2026-12-20" },
    });
    expect(evidenced.ok).toBe(true);
  });

  it("rejects dark patterns: hidden fees, pre-checked consent, confirmshaming, roach motel", () => {
    const result = validateCroChecklist({
      ...clean,
      hiddenFees: true,
      consent: { preCheckedBoxes: true, explicitOptIn: false },
      cancellation: { selfServe: false, steps: 7 },
      declineCopy: ["No thanks, I hate saving money"],
    });
    expect(result.ok).toBe(false);
    expect(result.violations.filter((v) => v.code === "dark_pattern").length).toBeGreaterThanOrEqual(5);
  });
});

describe("G4 channels and templates", () => {
  it("channel descriptors are honestly not_configured by default", () => {
    for (const channel of listMarketingChannels()) {
      expect(channel.status).toBe("not_configured");
      expect(channel.publicationCapable).toBe(false);
    }
    const withEvidence = getMarketingChannel("gohighlevel", {
      gohighlevel: "ghl:account-evidence-1",
    });
    expect(withEvidence.status).toBe("evidence_recorded_not_live_verified");
    expect(getMarketingChannel("creative_studio").displayName).toBe("Creative Studio");
    expect(getMarketingChannel("social_planner").displayName).toBe("Social Planner");
  });

  it("templates cover Press/Digital/Automate/Labs/Media/Quant-limited with KDP guards on Press", () => {
    expect(GROWTH_WORKFLOW_TEMPLATES.map((t) => t.id)).toEqual([
      "press",
      "digital",
      "automate",
      "labs",
      "media",
      "quant_limited",
    ]);
    const press = getGrowthTemplate("press");
    expect(press.policyGuards.join(" ")).toMatch(/KDP/);
    expect(validateTemplateTactic("press", "buy fake reviews for the launch").ok).toBe(false);
    expect(validateTemplateTactic("press", "keyword stuffing the subtitle").ok).toBe(false);
    expect(() => assertTemplateTacticAllowed("press", "review exchange with other authors")).toThrow(
      ValidationError,
    );
    expect(validateTemplateTactic("digital", "publish an honest product preview").ok).toBe(true);
  });

  it("quant-limited template rejects performance/guaranteed tactics", () => {
    expect(getGrowthTemplate("quant_limited").quantLimited).toBe(true);
    expect(validateTemplateTactic("quant_limited", "advertise 20 percent monthly returns").ok).toBe(false);
    expect(validateTemplateTactic("quant_limited", "guaranteed returns for subscribers").ok).toBe(false);
    expect(
      validateTemplateTactic("quant_limited", "publish an educational explainer on risk management").ok,
    ).toBe(true);
  });

  it("publication env flag defaults to blocked", () => {
    expect(isExternalPublicationEnabled({})).toBe(false);
    expect(isExternalPublicationEnabled({ EXTERNAL_PUBLICATION_ENABLED: "false" })).toBe(false);
    expect(isExternalPublicationEnabled({ EXTERNAL_PUBLICATION_ENABLED: "true" })).toBe(true);
  });
});

describe("G4 marketing context registry", () => {
  it("registers and resolves a per-business context", () => {
    const registry = makeRegistry();
    const context = registry.registerContext(contextInput("biz-a"));
    expect(context.version).toBe(1);
    expect(context.claims[0]?.status).toBe("substantiated");
    expect(registry.getContextForBusiness(WS, "biz-a").id).toBe(context.id);
    expect(
      registry.resolveContextForUse({ contextId: context.id, workspaceId: WS, businessId: "biz-a" }).id,
    ).toBe(context.id);
  });

  it("rejects cross-business and cross-workspace context use (anti cross-contamination)", () => {
    const registry = makeRegistry();
    const contextA = registry.registerContext(contextInput("biz-a"));
    registry.registerContext(contextInput("biz-b"));
    expect(() =>
      registry.resolveContextForUse({ contextId: contextA.id, workspaceId: WS, businessId: "biz-b" }),
    ).toThrow(PolicyBlockedError);
    expect(() =>
      registry.resolveContextForUse({ contextId: contextA.id, workspaceId: "ws-2", businessId: "biz-a" }),
    ).toThrow(/cross-contamination/);
    expect(() => registry.registerContext(contextInput("biz-a"))).toThrow(/already exists/);
  });

  it("rejects guaranteed-return and unsubstantiated claims inside a context", () => {
    const registry = makeRegistry();
    const guaranteed = contextInput("biz-a");
    guaranteed.claims = [{ text: "Guaranteed income for buyers", substantiationRefs: ["x"] }];
    expect(() => registry.registerContext(guaranteed)).toThrow(/guaranteed_return_claim/);
    const unsubstantiated = contextInput("biz-a");
    unsubstantiated.claims = [{ text: "Saves 10 hours a week", substantiationRefs: [] }];
    expect(() => registry.registerContext(unsubstantiated)).toThrow(/unsubstantiated_claim/);
  });

  it("quant context rejects performance claims; trading secrets are never accepted", () => {
    const registry = makeRegistry();
    const quant = contextInput("biz-quant");
    quant.businessKind = "quant";
    quant.positioning = "Educational content about systematic trading concepts";
    quant.offer = { name: "Quant Education", description: "Educational newsletter" };
    quant.claims = [{ text: "Earns 20 percent monthly returns", substantiationRefs: ["backtest:1"] }];
    expect(() => registry.registerContext(quant)).toThrow(/performance_claim_quant_limited/);

    const withSecret = contextInput("biz-a");
    Object.assign(withSecret, { ["trading" + "Credentials"]: "must-never-be-here" });
    expect(() => registry.registerContext(withSecret)).toThrow(/trading credentials/);
  });
});

describe("G4 marketing workflow engine", () => {
  function setupEngine(options?: {
    externalPublicationEnabled?: boolean;
    channelEvidence?: boolean;
  }): { registry: MarketingContextRegistry; engine: MarketingWorkflowEngine; contextId: string } {
    const registry = makeRegistry();
    const context = registry.registerContext(contextInput("biz-a"));
    const engine = new MarketingWorkflowEngine({
      contexts: registry,
      clock,
      ids: sequentialIdGenerator(),
      externalPublicationEnabled: options?.externalPublicationEnabled ?? true,
      ...(options?.channelEvidence === false
        ? {}
        : { channelEvidenceRefs: { social_planner: "social:account-evidence-1" } }),
    });
    return { registry, engine, contextId: context.id };
  }

  function createWorkflow(engine: MarketingWorkflowEngine, contextId: string): string {
    return engine.createWorkflow({
      workspaceId: WS,
      businessId: "biz-a",
      contextId,
      objective: "Grow qualified signups for the planner bundle",
      channelId: "social_planner",
      templateId: "digital",
    }).id;
  }

  function walkToApproval(engine: MarketingWorkflowEngine, workflowId: string): void {
    engine.advance(workflowId); // research
    engine.advance(workflowId, { evidenceRefs: ["research:notes-1"] }); // positioning
    engine.advance(workflowId); // offer
    engine.advance(workflowId); // brief
    engine.attachCopy(workflowId, "A practical planner bundle with printable weekly layouts.");
    engine.advance(workflowId); // assets
    engine.advance(workflowId, { evidenceRefs: ["creative-studio:project-1"] }); // campaign
    engine.advance(workflowId); // compliance
    engine.advance(workflowId, {
      complianceReport: { passed: true, croChecklistPassed: true, evidenceRefs: ["compliance:report-1"] },
    }); // approval
  }

  it("walks the full stage machine to completed without claiming live publication", () => {
    const { engine, contextId } = setupEngine();
    const workflowId = createWorkflow(engine, contextId);
    walkToApproval(engine, workflowId);
    engine.recordApproval(workflowId, {
      approvedBy: "owner",
      approvalRef: "approval:1",
      role: "owner",
    });
    const authorized = engine.advance(workflowId); // publication_authorized
    expect(authorized.stage).toBe("publication_authorized");
    expect(authorized.publication?.livePublished).toBe(false);
    engine.advance(workflowId); // analytics
    engine.advance(workflowId, { evidenceRefs: ["analytics:observed-1"] }); // optimization
    const completed = engine.advance(workflowId, { note: "Iterate on headline next cycle" });
    expect(completed.stage).toBe("completed");
    expect(completed.status).toBe("completed");
    expect(completed.history.map((h) => h.to)).toEqual([...MARKETING_WORKFLOW_STAGES.slice(1)]);
  });

  it("rejects creating a workflow with another business's context", () => {
    const { registry, engine, contextId } = setupEngine();
    registry.registerContext(contextInput("biz-b"));
    expect(() =>
      engine.createWorkflow({
        workspaceId: WS,
        businessId: "biz-b",
        contextId,
        objective: "Grow signups",
        channelId: "social_planner",
      }),
    ).toThrow(PolicyBlockedError);
  });

  it("blocks publication without owner approval", () => {
    const { engine, contextId } = setupEngine({ externalPublicationEnabled: true });
    const workflowId = createWorkflow(engine, contextId);
    walkToApproval(engine, workflowId);
    expect(() => engine.advance(workflowId)).toThrow(/owner approval/);
  });

  it("blocks publication when EXTERNAL_PUBLICATION_ENABLED is off, even with approval", () => {
    const { engine, contextId } = setupEngine({ externalPublicationEnabled: false });
    const workflowId = createWorkflow(engine, contextId);
    walkToApproval(engine, workflowId);
    engine.recordApproval(workflowId, { approvedBy: "owner", approvalRef: "a:1", role: "owner" });
    expect(() => engine.advance(workflowId)).toThrow(/EXTERNAL_PUBLICATION_ENABLED/);
  });

  it("blocks publication when the channel is not_configured", () => {
    const { engine, contextId } = setupEngine({ channelEvidence: false });
    const workflowId = createWorkflow(engine, contextId);
    walkToApproval(engine, workflowId);
    engine.recordApproval(workflowId, { approvedBy: "owner", approvalRef: "a:1", role: "owner" });
    expect(() => engine.advance(workflowId)).toThrow(/not_configured/);
  });

  it("enforces gates: evidence, validated copy, compliance report, owner-only approval", () => {
    const { engine, contextId } = setupEngine();
    const workflowId = createWorkflow(engine, contextId);
    engine.advance(workflowId); // research
    expect(() => engine.advance(workflowId)).toThrow(/evidence/); // positioning needs research evidence
    engine.advance(workflowId, { evidenceRefs: ["research:1"] });
    engine.advance(workflowId); // offer
    engine.advance(workflowId); // brief
    expect(() => engine.attachCopy(workflowId, "Guaranteed returns for every buyer!")).toThrow(
      /guaranteed_return_claim/,
    );
    engine.attachCopy(workflowId, "Honest planner bundle copy.");
    engine.advance(workflowId); // assets
    engine.advance(workflowId, { evidenceRefs: ["asset:1"] }); // campaign
    engine.advance(workflowId); // compliance
    expect(() => engine.advance(workflowId)).toThrow(/compliance report/);
    engine.advance(workflowId, {
      complianceReport: { passed: true, croChecklistPassed: false, evidenceRefs: ["c:1"] },
    }); // approval
    expect(() =>
      engine.recordApproval(workflowId, { approvedBy: "agent", approvalRef: "a:1", role: "agent" }),
    ).toThrow(/owner/);
  });
});

describe("G4 marketing analytics", () => {
  function makeAnalytics(): MarketingAnalytics {
    return new MarketingAnalytics({ clock, ids: sequentialIdGenerator() });
  }

  it("observed requires a source; estimates require assumptions and stay labeled/unblended", () => {
    const analytics = makeAnalytics();
    expect(() =>
      analytics.recordMetric({
        workspaceId: WS,
        businessId: "biz-a",
        metric: "clicks",
        value: 100,
        unit: "count",
        basis: "observed",
        observedAt: "2026-12-20T00:00:00Z",
      }),
    ).toThrow(/sourceRef/);
    expect(() =>
      analytics.recordMetric({
        workspaceId: WS,
        businessId: "biz-a",
        metric: "clicks",
        value: 100,
        unit: "count",
        basis: "estimate",
        observedAt: "2026-12-20T00:00:00Z",
      }),
    ).toThrow(/assumptions/);
    analytics.recordMetric({
      workspaceId: WS,
      businessId: "biz-a",
      metric: "clicks",
      value: 120,
      unit: "count",
      basis: "observed",
      sourceRef: "plausible:export-1",
      observedAt: "2026-12-20T00:00:00Z",
    });
    analytics.recordMetric({
      workspaceId: WS,
      businessId: "biz-a",
      metric: "clicks",
      value: 999,
      unit: "count",
      basis: "estimate",
      assumptions: ["assumes 8x reach uplift"],
      observedAt: "2026-12-20T00:00:00Z",
    });
    const summary = analytics.summarizeMetric({ workspaceId: WS, businessId: "biz-a", metric: "clicks" });
    expect(summary.observed).toEqual({ total: 120, count: 1 });
    expect(summary.estimates.total).toBe(999);
    expect(summary.estimates.label).toBe("estimate_not_observed");
    expect(summary.blendedTotal).toBeNull();
  });

  it("personal-data metrics require consent basis and consent_verified flag", () => {
    const analytics = makeAnalytics();
    const base = {
      workspaceId: WS,
      businessId: "biz-a",
      metric: "identified_visitors",
      value: 10,
      unit: "count",
      basis: "observed" as const,
      sourceRef: "crm:export-1",
      observedAt: "2026-12-20T00:00:00Z",
      containsPersonalData: true,
    };
    expect(() => analytics.recordMetric(base)).toThrow(/consentBasis/);
    expect(() => analytics.recordMetric({ ...base, consentBasis: "explicit_consent" })).toThrow(
      /consent_verified/,
    );
    expect(() =>
      analytics.recordMetric({
        ...base,
        consentBasis: "explicit_consent",
        privacyFlags: ["consent_verified"],
      }),
    ).not.toThrow();
  });

  it("attribution without evidence is rejected; consent and self-report rules enforced", () => {
    const analytics = makeAnalytics();
    const base = {
      workspaceId: WS,
      businessId: "biz-a",
      campaignId: "camp-1",
      model: "last_touch" as const,
      conversions: 5,
      revenueMinor: 9500,
      currency: "USD",
      consentStatus: "granted" as const,
    };
    expect(() => analytics.recordAttribution({ ...base, evidenceRefs: [] })).toThrow(/evidence/);
    expect(() =>
      analytics.recordAttribution({ ...base, evidenceRefs: ["utm:log-1"], consentStatus: "unknown" }),
    ).toThrow(/consentStatus/);
    const observed = analytics.recordAttribution({ ...base, evidenceRefs: ["utm:log-1"] });
    expect(observed.basis).toBe("observed");
    expect(() =>
      analytics.recordAttribution({ ...base, model: "self_reported", evidenceRefs: ["survey:1"] }),
    ).toThrow(/assumptions/);
    const estimate = analytics.recordAttribution({
      ...base,
      model: "self_reported",
      evidenceRefs: ["survey:1"],
      assumptions: ["survey self-report, unverified"],
    });
    expect(estimate.basis).toBe("estimate");
  });

  it("conversion rate math in bps, null without denominator", () => {
    expect(MarketingAnalytics.conversionRateBps({ visitors: 1000, conversions: 200 })).toBe(2000);
    expect(MarketingAnalytics.conversionRateBps({ visitors: 0, conversions: 0 })).toBeNull();
    expect(() => MarketingAnalytics.conversionRateBps({ visitors: 10, conversions: 11 })).toThrow(
      ValidationError,
    );
  });
});

describe("G4 experimentation", () => {
  function makeExperiment(registry: GrowthExperimentRegistry): string {
    return registry.createExperiment({
      workspaceId: WS,
      businessId: "biz-a",
      hypothesis: "New headline increases signup conversion",
      primaryMetric: "signup_conversion",
      variants: ["control", "variant-b"],
      guardrails: [
        { metric: "refund_rate", direction: "lower_is_better", maxRelativeDegradationBps: 1000 },
      ],
      baselineRate: 0.1,
      minimumDetectableEffect: 0.05,
      minDurationDays: 7,
    }).id;
  }

  it("sample-size calculation is sane and grows as the effect shrinks", () => {
    const n = requiredSampleSizePerVariant({ baselineRate: 0.1, minimumDetectableEffect: 0.02 });
    expect(n).toBeGreaterThan(3700);
    expect(n).toBeLessThan(4000);
    const smaller = requiredSampleSizePerVariant({ baselineRate: 0.1, minimumDetectableEffect: 0.01 });
    expect(smaller).toBeGreaterThan(n * 3);
    expect(() => requiredSampleSizePerVariant({ baselineRate: 0, minimumDetectableEffect: 0.02 })).toThrow(
      ValidationError,
    );
  });

  it("rejects premature winner: insufficient samples", () => {
    const registry = new GrowthExperimentRegistry({ clock, ids: sequentialIdGenerator() });
    const id = makeExperiment(registry);
    registry.recordResults(id, {
      elapsedDays: 14,
      results: [
        { variantId: "control", samples: 100, conversions: 10, guardrailValues: { refund_rate: 0.02 } },
        { variantId: "variant-b", samples: 100, conversions: 30, guardrailValues: { refund_rate: 0.02 } },
      ],
    });
    expect(registry.evaluate(id).status).toBe("insufficient_data");
    expect(() => registry.declareWinner(id, "variant-b")).toThrow(/Premature winner/);
  });

  it("rejects premature winner: minimum duration not reached", () => {
    const registry = new GrowthExperimentRegistry({ clock, ids: sequentialIdGenerator() });
    const id = makeExperiment(registry);
    registry.recordResults(id, {
      elapsedDays: 2,
      results: [
        { variantId: "control", samples: 1000, conversions: 100, guardrailValues: { refund_rate: 0.02 } },
        { variantId: "variant-b", samples: 1000, conversions: 160, guardrailValues: { refund_rate: 0.021 } },
      ],
    });
    expect(registry.evaluate(id).status).toBe("insufficient_data");
    expect(() => registry.declareWinner(id, "variant-b")).toThrow(PolicyBlockedError);
  });

  it("rejects winner when not significant or guardrail breached", () => {
    const registry = new GrowthExperimentRegistry({ clock, ids: sequentialIdGenerator() });
    const id = makeExperiment(registry);
    registry.recordResults(id, {
      elapsedDays: 14,
      results: [
        { variantId: "control", samples: 1000, conversions: 100, guardrailValues: { refund_rate: 0.02 } },
        { variantId: "variant-b", samples: 1000, conversions: 105, guardrailValues: { refund_rate: 0.02 } },
      ],
    });
    expect(registry.evaluate(id).status).toBe("not_significant");
    expect(() => registry.declareWinner(id, "variant-b")).toThrow(/Premature winner/);

    const registry2 = new GrowthExperimentRegistry({ clock, ids: sequentialIdGenerator() });
    const id2 = makeExperiment(registry2);
    registry2.recordResults(id2, {
      elapsedDays: 14,
      results: [
        { variantId: "control", samples: 1000, conversions: 100, guardrailValues: { refund_rate: 0.02 } },
        { variantId: "variant-b", samples: 1000, conversions: 160, guardrailValues: { refund_rate: 0.04 } },
      ],
    });
    expect(registry2.evaluate(id2).status).toBe("guardrail_breached");
    expect(() => registry2.declareWinner(id2, "variant-b")).toThrow(PolicyBlockedError);
  });

  it("declares a winner only with samples + duration + significance + guardrails ok", () => {
    const registry = new GrowthExperimentRegistry({ clock, ids: sequentialIdGenerator() });
    const id = makeExperiment(registry);
    registry.recordResults(id, {
      elapsedDays: 14,
      results: [
        { variantId: "control", samples: 1000, conversions: 100, guardrailValues: { refund_rate: 0.02 } },
        { variantId: "variant-b", samples: 1000, conversions: 160, guardrailValues: { refund_rate: 0.021 } },
      ],
    });
    const evaluation = registry.evaluate(id);
    expect(evaluation.status).toBe("significant");
    expect(evaluation.comparisons[0]?.pValue).toBeLessThan(0.05);
    const decided = registry.declareWinner(id, "variant-b");
    expect(decided.status).toBe("winner_declared");
    expect(decided.winnerVariantId).toBe("variant-b");
  });
});

describe("G4 financial intelligence", () => {
  function makeFinance(): GrowthFinance {
    return new GrowthFinance({ clock, ids: sequentialIdGenerator() });
  }

  function record(
    finance: GrowthFinance,
    kind: Parameters<GrowthFinance["recordEntry"]>[0]["kind"],
    amountMinor: number,
    key: string,
    extra?: Partial<Parameters<GrowthFinance["recordEntry"]>[0]>,
  ): void {
    finance.recordEntry({
      workspaceId: WS,
      businessId: "biz-a",
      projectId: "proj-1",
      campaignId: "camp-1",
      kind,
      basis: "actual",
      amountMinor,
      currency: "USD",
      occurredAt: "2026-12-10T00:00:00Z",
      sourceRef: "ledger:export-1",
      idempotencyKey: key,
      ...extra,
    });
  }

  it("CAC and margin math; nulls instead of fabricated values", () => {
    expect(
      customerAcquisitionCostMinor({
        marketingMinor: 10_000,
        adsMinor: 20_000,
        salesMinor: 5_000,
        leadMinor: 5_000,
        newCustomers: 20,
      }),
    ).toBe(2_000);
    expect(
      customerAcquisitionCostMinor({
        marketingMinor: 10_000,
        adsMinor: 0,
        salesMinor: 0,
        leadMinor: 0,
        newCustomers: 0,
      }),
    ).toBeNull();
    expect(marginBps({ revenueMinor: 100_000, costsMinor: 40_000 })).toBe(6_000);
    expect(marginBps({ revenueMinor: 0, costsMinor: 40_000 })).toBeNull();
  });

  it("summary: revenue types, refunds/chargebacks/fees, cost categories, CAC, margin", () => {
    const finance = makeFinance();
    record(finance, "product_sale", 100_000, "k1");
    record(finance, "subscription_revenue", 50_000, "k2");
    record(finance, "refund", 10_000, "k3");
    record(finance, "chargeback", 5_000, "k4");
    record(finance, "marketplace_fee", 7_500, "k5");
    record(finance, "payment_fee", 2_500, "k6");
    record(finance, "marketing_cost", 10_000, "k7");
    record(finance, "ads_cost", 20_000, "k8");
    record(finance, "sales_cost", 5_000, "k9");
    record(finance, "ai_cost", 3_000, "k10");
    record(finance, "lead_cost", 5_000, "k11");
    record(finance, "other_cost", 2_000, "k12");

    const summary = finance.summary({
      workspaceId: WS,
      businessId: "biz-a",
      fromMonth: "2026-12",
      toMonth: "2026-12",
      newCustomers: 20,
    });
    expect(summary.revenueByType).toEqual({ product_sale: 100_000, subscription_revenue: 50_000 });
    expect(summary.grossRevenueMinor).toBe(150_000);
    expect(summary.netRevenueMinor).toBe(125_000);
    expect(summary.recognizedIncomeMinor).toBe(125_000);
    expect(summary.totalCostsMinor).toBe(45_000);
    expect(summary.contributionMinor).toBe(80_000);
    expect(summary.marginBps).toBe(6_400);
    expect(summary.cacMinor).toBe(2_000);
    expect(summary.costsByCategory.aiMinor).toBe(3_000);
  });

  it("pipeline/simulated/forecast are never income and require assumptions", () => {
    const finance = makeFinance();
    record(finance, "product_sale", 100_000, "actual-1");
    expect(() =>
      record(finance, "service_revenue", 80_000, "pipe-1", {
        basis: "pipeline",
        assumptions: ["proposal sent"],
        countAsIncome: true,
      }),
    ).toThrow(/not income/);
    expect(() => assertIncomeBasis("simulated")).toThrow(ValidationError);
    expect(() => record(finance, "service_revenue", 80_000, "pipe-2", { basis: "pipeline" })).toThrow(
      /assumptions/,
    );
    record(finance, "service_revenue", 80_000, "pipe-3", {
      basis: "pipeline",
      assumptions: ["proposal sent, decision in January"],
      probabilityBps: 2_500,
    });
    record(finance, "product_sale", 999_999, "sim-1", {
      basis: "simulated",
      assumptions: ["sandbox scenario"],
    });
    record(finance, "product_sale", 60_000, "fc-1", {
      basis: "forecast",
      assumptions: ["assumes current conversion holds"],
    });
    const summary = finance.summary({
      workspaceId: WS,
      businessId: "biz-a",
      fromMonth: "2026-12",
      toMonth: "2026-12",
    });
    expect(summary.recognizedIncomeMinor).toBe(100_000);
    expect(summary.pipelineGrossMinor).toBe(80_000);
    expect(summary.pipelineExpectedMinor).toBe(20_000);
    expect(summary.simulatedRevenueMinor).toBe(999_999);
    expect(summary.forecastRevenueMinor).toBe(60_000);
  });

  it("idempotent entries and per-campaign attribution breakdown", () => {
    const finance = makeFinance();
    record(finance, "product_sale", 10_000, "dup-1");
    const duplicate = finance.recordEntry({
      workspaceId: WS,
      businessId: "biz-a",
      campaignId: "camp-1",
      kind: "product_sale",
      basis: "actual",
      amountMinor: 10_000,
      currency: "USD",
      occurredAt: "2026-12-10T00:00:00Z",
      sourceRef: "ledger:export-1",
      idempotencyKey: "dup-1",
    });
    expect(duplicate.duplicate).toBe(true);
    record(finance, "ads_cost", 4_000, "camp2-ads", { campaignId: "camp-2" });
    const byCampaign = finance.summaryByDimension({
      workspaceId: WS,
      dimension: "campaign",
      fromMonth: "2026-12",
      toMonth: "2026-12",
    });
    expect(byCampaign.map((g) => g.groupKey)).toEqual(["camp-1", "camp-2"]);
    expect(byCampaign[0]?.summary.recognizedIncomeMinor).toBe(10_000);
    expect(byCampaign[1]?.summary.totalCostsMinor).toBe(4_000);
  });

  it("forecasts require explicit assumptions and compound deterministically", () => {
    expect(() =>
      buildRevenueForecast({ baseMonthlyMinor: 10_000, growthBpsPerMonth: 1_000, months: 3, assumptions: [] }),
    ).toThrow(/assumptions/);
    const lines = buildRevenueForecast({
      baseMonthlyMinor: 10_000,
      growthBpsPerMonth: 1_000,
      months: 3,
      assumptions: ["10% monthly growth, churn unchanged"],
    });
    expect(lines.map((l) => l.amountMinor)).toEqual([10_000, 11_000, 12_100]);
    expect(lines.every((l) => l.basis === "forecast")).toBe(true);
  });
});
