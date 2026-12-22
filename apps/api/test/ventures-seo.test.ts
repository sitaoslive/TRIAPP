import { describe, expect, it } from "vitest";
import {
  BudgetPolicyError,
  ConflictError,
  PolicyBlockedError,
  ValidationError,
} from "../src/errors/app-error.js";
import {
  ALTORANK_LICENSE,
  ALTORANK_PINNED_COMMIT,
  ALTORANK_POSTURE,
  CMS_ADAPTER_REGISTRY,
  PublishingApprovalEngine,
  WEBSITE_READINESS_CHECKS,
  analyzeContentGaps,
  assertAltoRankAdapterEnabled,
  assertArticleDraftPublishable,
  assertCmsAdapterCanPublishLive,
  assertOmniRouteSeoAdapter,
  assertSearchDataAccess,
  assertSourcedMetric,
  auditWebsiteReadiness,
  buildTopicalPlan,
  classifySearchIntent,
  clusterKeywords,
  createAiVisibilityMeasurement,
  createContentPlan,
  createContentPlanItem,
  createKeywordRecord,
  evaluateArticleDraft,
  evaluateOmniRouteSeoAdapter,
  evaluateSearchDataAccess,
  exportArticle,
  getCmsAdapter,
  listCmsAdapters,
  renderHtmlExport,
  renderMarkdownExport,
  sourcedMetric,
  summarizeAiVisibility,
  validateContentPlanItem,
  venturesSeoCounts,
  verifyPublishedUrl,
  type ArticleDraftInput,
  type ContentPlanItemInput,
} from "../src/modules/ventures/seo.js";
import { sequentialIdGenerator } from "../src/modules/revenue-engine/types.js";

const WS = "ws-1";
const BIZ = "biz-1";

function keyword(query: string) {
  return createKeywordRecord({ workspaceId: WS, businessId: BIZ, query });
}

const GOOD_SENTENCES = [
  "A weekly planner helps busy professionals see priorities clearly before the workweek begins and small tasks start competing for attention.",
  "Start by listing fixed commitments, then place focused work blocks around meetings so important projects keep protected time every single day.",
  "Review the page each evening, move unfinished items deliberately, and note one lesson that will make tomorrow planning calmer and simpler.",
  "Keep the layout visible on your desk, use consistent symbols for deadlines, and leave white space so changes never feel chaotic.",
];
const GOOD_BODY = [...GOOD_SENTENCES, ...GOOD_SENTENCES].join(" ");

function goodDraft(overrides?: Partial<ArticleDraftInput>): ArticleDraftInput {
  return {
    businessId: BIZ,
    title: "Weekly Planning Basics",
    body: GOOD_BODY,
    authorId: "agent-1",
    authorKind: "agent",
    claims: [
      {
        text: "The planner layout includes sections for priorities and deadlines",
        sourceRefs: ["product:spec-v1"],
      },
    ],
    internalLinks: [{ anchor: "planning guide", url: "/guides/planning" }],
    targetKeyword: "weekly planner",
    ...overrides,
  };
}

function planItem(overrides?: Partial<ContentPlanItemInput>): ContentPlanItemInput {
  return {
    businessId: BIZ,
    title: "Weekly Planner Guide",
    topic: "weekly planning",
    audience: "busy professionals",
    intent: "informational",
    objective: "teach a repeatable weekly planning routine",
    evidenceRefs: ["research:interviews-2026"],
    cta: { label: "Download the template", destination: "/templates/weekly" },
    measurement: {
      primaryMetric: "template downloads from organic search",
      method: "first-party analytics + Search Console",
      reviewCadence: "monthly",
    },
    ...overrides,
  };
}

describe("§15 AltoRank posture", () => {
  it("pins commit/license and keeps the adapter disabled awaiting license review", () => {
    expect(ALTORANK_PINNED_COMMIT).toBe("6cf37f1d6f8b419b9feb8ce9f696d6c544c1639e");
    expect(ALTORANK_LICENSE).toBe("AGPL-3.0-only");
    expect(ALTORANK_POSTURE.vendoring).toBe("prohibited_no_vendoring");
    expect(ALTORANK_POSTURE.adapterStatus).toBe("disabled");
    expect(ALTORANK_POSTURE.adapterBlocker).toBe("awaiting_license_review");
    expect(ALTORANK_POSTURE.cmsAdapters).toBe("experimental_unverified");
    expect(ALTORANK_POSTURE.aiVisibility).toBe("unresolved_not_activated");
    expect(ALTORANK_POSTURE.dataForSeo).toBe("cost_gated_budget_required");
    expect(ALTORANK_POSTURE.upstreamModelProtocol).toBe("anthropic_required");
    expect(ALTORANK_POSTURE.omniRouteRequirement).toContain("protocol_translation");
    expect(ALTORANK_POSTURE.liveVerified).toBe(false);
  });

  it("refuses to enable the AltoRank adapter", () => {
    expect(() => assertAltoRankAdapterEnabled()).toThrow(PolicyBlockedError);
  });
});

describe("sourced metrics", () => {
  it("rejects bare numbers and values without a source label", () => {
    expect(() => assertSourcedMetric(1200, "searchVolume")).toThrow(ValidationError);
    expect(() =>
      assertSourcedMetric({ value: 1200, source: null, basis: "estimate" }, "searchVolume"),
    ).toThrow(/unsourced/);
    expect(() => sourcedMetric(10)).toThrow(ValidationError);
  });

  it("keeps unknown metrics null and accepts sourced values", () => {
    expect(assertSourcedMetric(null, "x")).toEqual({ value: null, source: null, basis: "unknown" });
    expect(sourcedMetric(1200, "dataforseo:export-1", "estimate")).toEqual({
      value: 1200,
      source: "dataforseo:export-1",
      basis: "estimate",
    });
    expect(() => sourcedMetric(-1, "src")).toThrow(ValidationError);
  });
});

describe("§16 keyword intent + record", () => {
  it("classifies transactional intent (EN + ES)", () => {
    expect(classifySearchIntent("buy printable planner").intent).toBe("transactional");
    expect(classifySearchIntent("planner pricing").intent).toBe("transactional");
    expect(classifySearchIntent("comprar planificador semanal").intent).toBe("transactional");
    expect(classifySearchIntent("coffee shop near me").intent).toBe("transactional");
  });

  it("classifies commercial investigation intent", () => {
    expect(classifySearchIntent("best weekly planner app").intent).toBe("commercial");
    expect(classifySearchIntent("planner vs notebook").intent).toBe("commercial");
    expect(classifySearchIntent("mejor planificador semanal").intent).toBe("commercial");
  });

  it("classifies informational intent and defaults with low confidence", () => {
    expect(classifySearchIntent("how to plan your week").intent).toBe("informational");
    expect(classifySearchIntent("como planificar tu semana").intent).toBe("informational");
    const fallback = classifySearchIntent("weekly planning");
    expect(fallback.intent).toBe("informational");
    expect(fallback.confidence).toBe("low");
  });

  it("classifies navigational intent via brand terms and site-seeking patterns", () => {
    expect(
      classifySearchIntent("trinity planner", { brandTerms: ["trinity"] }).intent,
    ).toBe("navigational");
    expect(classifySearchIntent("trinity login").intent).toBe("navigational");
  });

  it("creates keyword records with null (never fabricated) metrics by default", () => {
    const record = keyword("best weekly planner");
    expect(record.intent).toBe("commercial");
    expect(record.searchVolume.value).toBeNull();
    expect(record.currentRank.value).toBeNull();
    expect(record.tokens).toContain("planner");
  });

  it("rejects unsourced keyword metrics and invalid ranks", () => {
    expect(() =>
      createKeywordRecord({
        workspaceId: WS,
        businessId: BIZ,
        query: "planner",
        searchVolume: 5000,
      }),
    ).toThrow(/unsourced/);
    expect(() =>
      createKeywordRecord({
        workspaceId: WS,
        businessId: BIZ,
        query: "planner",
        currentRank: sourcedMetric(0, "gsc:export"),
      }),
    ).toThrow(ValidationError);
    const sourced = createKeywordRecord({
      workspaceId: WS,
      businessId: BIZ,
      query: "planner",
      currentRank: sourcedMetric(7, "gsc:export-2026-12"),
    });
    expect(sourced.currentRank).toMatchObject({ value: 7, source: "gsc:export-2026-12" });
  });
});

describe("keyword clustering", () => {
  it("clusters by token overlap and keeps singletons", () => {
    const clusters = clusterKeywords([
      keyword("printable weekly planner"),
      keyword("printable planner templates"),
      keyword("weekly planner printable"),
      keyword("dog training tips"),
    ]);
    expect(clusters).toHaveLength(2);
    const planner = clusters.find((cluster) => cluster.queries.length === 3);
    expect(planner?.sharedTokens).toContain("planner");
    expect(clusters.some((cluster) => cluster.queries[0] === "dog training tips")).toBe(true);
  });

  it("is deterministic and validates the threshold", () => {
    const input = [keyword("meal planning guide"), keyword("meal planning tips")];
    expect(clusterKeywords(input)).toEqual(clusterKeywords(input));
    expect(() => clusterKeywords(input, { overlapThreshold: 0 })).toThrow(ValidationError);
    expect(() => clusterKeywords(input, { overlapThreshold: 2 })).toThrow(ValidationError);
  });
});

describe("§17 content gaps + topical plan", () => {
  it("returns competitor topics minus own topics, merging duplicates", () => {
    const analysis = analyzeContentGaps({
      ownTopics: ["weekly planner guide"],
      competitorTopics: [
        { topic: "weekly planner guide", competitor: "rival-a", evidenceRefs: ["crawl:a"] },
        { topic: "meal planning for families", competitor: "rival-a", evidenceRefs: ["crawl:a"] },
        { topic: "meal planning for families", competitor: "rival-b", evidenceRefs: ["crawl:b"] },
        { topic: "budgeting basics", competitor: "rival-b" },
      ],
    });
    expect(analysis.summary).toEqual({ competitorTopics: 3, gapCount: 2, coveredCount: 1 });
    const meal = analysis.gaps.find((gap) => gap.topic.startsWith("meal"));
    expect(meal?.competitors).toEqual(["rival-a", "rival-b"]);
    expect(meal?.sourceStatus).toBe("sourced");
    expect(analysis.gaps.find((gap) => gap.topic === "budgeting basics")?.sourceStatus).toBe(
      "unsourced",
    );
    expect(analysis.fabricatedMetrics).toBe(false);
  });

  it("builds a pillar plan ordered structurally, without invented volume", () => {
    const clusters = clusterKeywords([
      keyword("buy printable planner"),
      keyword("how to plan your week"),
      keyword("plan your week guide"),
    ]);
    const plan = buildTopicalPlan({
      businessId: BIZ,
      pillarTopic: "weekly planning",
      clusters,
      gaps: [
        {
          topic: "printable planner",
          competitors: ["rival-a"],
          evidenceRefs: ["crawl:a"],
          sourceStatus: "sourced",
          status: "gap",
        },
      ],
    });
    expect(plan.items[0]?.role).toBe("pillar");
    expect(plan.items.length).toBe(clusters.length + 1);
    expect(plan.items.every((item) => item.searchVolume.value === null)).toBe(true);
    const gapFiller = plan.items.find((item) => item.priorityBasis.includes("fills_content_gap"));
    expect(gapFiller).toBeDefined();
    expect(plan.items[1]).toBe(gapFiller);
  });
});

describe("§18 website readiness audit", () => {
  const allTrue = Object.fromEntries(WEBSITE_READINESS_CHECKS.map((check) => [check.id, true]));

  it("scores a fully supplied passing site as ready", () => {
    const audit = auditWebsiteReadiness({
      businessId: BIZ,
      siteUrl: "https://example.com",
      signals: allTrue,
    });
    expect(audit.score).toBe(100);
    expect(audit.coverage).toBe(1);
    expect(audit.grade).toBe("ready");
    expect(audit.fabricatedMetrics).toBe(false);
  });

  it("treats missing signals as unknown, lowering coverage not the score", () => {
    const audit = auditWebsiteReadiness({
      businessId: BIZ,
      siteUrl: "https://example.com",
      signals: { https: true, indexable: true },
    });
    expect(audit.score).toBe(100);
    expect(audit.coverage).toBeLessThan(0.5);
    expect(audit.grade).toBe("insufficient_evidence");
    expect(audit.findings.filter((finding) => finding.status === "unknown").length).toBe(
      WEBSITE_READINESS_CHECKS.length - 2,
    );
  });

  it("reports failures with remediation and per-category scores", () => {
    const audit = auditWebsiteReadiness({
      businessId: BIZ,
      siteUrl: "https://example.com",
      signals: { ...allTrue, https: false, sitemap: false },
    });
    expect(audit.score).toBeLessThan(100);
    const https = audit.findings.find((finding) => finding.checkId === "https");
    expect(https?.status).toBe("fail");
    expect(https?.remediation).toContain("HTTPS");
    expect(audit.byCategory.technical.score).toBeLessThan(100);
    expect(audit.byCategory.content.score).toBe(100);
  });

  it("rejects unsourced numeric metrics, unknown signals and bad URLs", () => {
    expect(() =>
      auditWebsiteReadiness({
        businessId: BIZ,
        siteUrl: "https://example.com",
        signals: allTrue,
        metrics: { organicTraffic: 42000 },
      }),
    ).toThrow(/unsourced/);
    expect(() =>
      auditWebsiteReadiness({
        businessId: BIZ,
        siteUrl: "https://example.com",
        signals: { made_up_signal: true },
      }),
    ).toThrow(/unknown readiness signal/);
    expect(() =>
      auditWebsiteReadiness({ businessId: BIZ, siteUrl: "not a url", signals: {} }),
    ).toThrow(ValidationError);
    const audit = auditWebsiteReadiness({
      businessId: BIZ,
      siteUrl: "https://example.com",
      signals: allTrue,
      metrics: { clicks: sourcedMetric(120, "gsc:2026-12") },
    });
    expect(audit.metrics["clicks"]?.value).toBe(120);
  });
});

describe("§19 content plan items", () => {
  it("accepts a complete plan item", () => {
    const item = createContentPlanItem(planItem());
    expect(item.status).toBe("planned");
    expect(validateContentPlanItem(planItem()).ok).toBe(true);
  });

  it("requires audience, intent, objective, evidence, CTA and measurement", () => {
    const validation = validateContentPlanItem(
      planItem({
        audience: " ",
        objective: "",
        evidenceRefs: [],
        cta: { label: "", destination: "javascript:alert(1)" },
        measurement: { primaryMetric: "", method: "", reviewCadence: "" },
      }),
    );
    expect(validation.ok).toBe(false);
    expect(validation.issues.join(" ")).toContain("audience");
    expect(validation.issues.join(" ")).toContain("evidenceRefs");
    expect(validation.issues.join(" ")).toContain("cta.destination");
    expect(validation.issues.join(" ")).toContain("measurement.primaryMetric");
    expect(() => createContentPlanItem(planItem({ audience: "" }))).toThrow(ValidationError);
  });

  it("rejects duplicate topics within a plan (cannibalization guard)", () => {
    expect(() =>
      createContentPlan([planItem(), planItem({ title: "Another Guide" })]),
    ).toThrow(ConflictError);
    expect(createContentPlan([planItem(), planItem({ topic: "meal planning" })])).toHaveLength(2);
  });
});

describe("§20 article draft quality + fact-check", () => {
  it("passes a sourced, linked, original draft", () => {
    const evaluation = evaluateArticleDraft(goodDraft());
    expect(evaluation.publishable).toBe(true);
    expect(evaluation.blockers).toEqual([]);
    expect(evaluation.metrics.wordCount).toBeGreaterThan(100);
    expect(evaluation.metrics.sourcedClaimCount).toBe(1);
    expect(evaluation.contentHash).toHaveLength(64);
    expect(() => assertArticleDraftPublishable(goodDraft())).not.toThrow();
  });

  it("blocks unsourced claims", () => {
    const evaluation = evaluateArticleDraft(
      goodDraft({ claims: [{ text: "Planners improve focus", sourceRefs: [] }] }),
    );
    expect(evaluation.publishable).toBe(false);
    expect(evaluation.blockers.map((b) => b.code)).toContain("unsourced_claim");
  });

  it("blocks numeric claims without unit/timeframe/scope context", () => {
    const evaluation = evaluateArticleDraft(
      goodDraft({
        claims: [{ text: "The bundle includes 40 templates", sourceRefs: ["product:spec"] }],
      }),
    );
    expect(evaluation.blockers.map((b) => b.code)).toContain("numeric_claim_without_context");
  });

  it("accepts numeric claims with context covering the body statement", () => {
    const sentence = "The template bundle includes 40 printable pages for weekly planning.";
    const evaluation = evaluateArticleDraft(
      goodDraft({
        body: `${GOOD_BODY} ${sentence}`,
        claims: [
          {
            text: sentence,
            sourceRefs: ["product:spec-v1"],
            numericContext: { unit: "printable pages", timeframe: "current version", scope: "template bundle" },
          },
        ],
      }),
    );
    expect(evaluation.blockers.map((b) => b.code)).not.toContain("numeric_claim_without_context");
    expect(evaluation.blockers.map((b) => b.code)).not.toContain("unsourced_numeric_statement");
    expect(evaluation.publishable).toBe(true);
  });

  it("blocks uncovered numeric statements in the body", () => {
    const evaluation = evaluateArticleDraft(
      goodDraft({ body: `${GOOD_BODY} Studies show productivity rises 87 percent overnight.` }),
    );
    expect(evaluation.blockers.map((b) => b.code)).toContain("unsourced_numeric_statement");
  });

  it("blocks performance promises and guaranteed rankings", () => {
    const evaluation = evaluateArticleDraft(
      goodDraft({ body: `${GOOD_BODY} We guarantee first page ranking for every article.` }),
    );
    expect(evaluation.blockers.map((b) => b.code)).toContain("performance_promise");
    const hashOne = evaluateArticleDraft(
      goodDraft({ body: `${GOOD_BODY} This method puts you #1 on Google quickly.` }),
    );
    expect(hashOne.publishable).toBe(false);
  });

  it("blocks fabricated review language and fake-review tactics", () => {
    const fabricated = evaluateArticleDraft(
      goodDraft({ body: `${GOOD_BODY} Our customers love this planner and left glowing praise.` }),
    );
    expect(fabricated.blockers.map((b) => b.code)).toContain("fabricated_review_risk");
    const tactic = evaluateArticleDraft(
      goodDraft({ body: `${GOOD_BODY} Some sellers buy fake reviews to look popular.` }),
    );
    expect(tactic.blockers.map((b) => b.code)).toContain("fake_review_tactic");
  });

  it("blocks near-duplicates vs the supplied corpus and warns on overlap", () => {
    const duplicate = evaluateArticleDraft(
      goodDraft({ corpus: [{ id: "own:old-post", text: GOOD_BODY }] }),
    );
    expect(duplicate.metrics.maxCorpusSimilarity).toBe(1);
    expect(duplicate.blockers.map((b) => b.code)).toContain("near_duplicate_content");
    const unrelated = evaluateArticleDraft(
      goodDraft({
        corpus: [
          {
            id: "rival:post",
            text: "Gardening in dry climates requires mulch, shade cloth, drip irrigation and patience through long hot summers.",
          },
        ],
      }),
    );
    expect(unrelated.metrics.maxCorpusSimilarity).toBeLessThan(0.35);
    expect(unrelated.publishable).toBe(true);
  });

  it("enforces brand voice: forbidden terms block, missing required terms warn", () => {
    const evaluation = evaluateArticleDraft(
      goodDraft({
        body: `${GOOD_BODY} This is a total game changer for everyone.`,
        brandVoice: { forbiddenTerms: ["game changer"], requiredTerms: ["Trinity"] },
      }),
    );
    expect(evaluation.blockers.map((b) => b.code)).toContain("forbidden_brand_term");
    expect(evaluation.warnings.map((w) => w.code)).toContain("missing_required_brand_term");
  });

  it("requires internal links and rejects external links listed as internal", () => {
    const none = evaluateArticleDraft(goodDraft({ internalLinks: [] }));
    expect(none.blockers.map((b) => b.code)).toContain("insufficient_internal_links");
    const external = evaluateArticleDraft(
      goodDraft({
        siteHost: "example.com",
        internalLinks: [{ anchor: "rival", url: "https://rival.example/guide" }],
      }),
    );
    expect(external.blockers.map((b) => b.code)).toContain("external_link_listed_as_internal");
    const duplicate = evaluateArticleDraft(
      goodDraft({
        internalLinks: [
          { anchor: "a", url: "/guides/planning" },
          { anchor: "b", url: "/guides/planning" },
        ],
      }),
    );
    expect(duplicate.warnings.map((w) => w.code)).toContain("duplicate_internal_link");
  });

  it("requires disclosure when affiliate/sponsored language appears", () => {
    const body = `${GOOD_BODY} This guide contains affiliate links to planner supplies.`;
    const missing = evaluateArticleDraft(goodDraft({ body }));
    expect(missing.blockers.map((b) => b.code)).toContain("missing_disclosure");
    const present = evaluateArticleDraft(
      goodDraft({
        body,
        disclosure: {
          required: true,
          present: true,
          text: "We may earn a commission from affiliate links.",
        },
      }),
    );
    expect(present.publishable).toBe(true);
  });

  it("blocks thin content and warns on missing target keyword / readability", () => {
    const thin = evaluateArticleDraft(goodDraft({ body: "Short draft about planners." }));
    expect(thin.blockers.map((b) => b.code)).toContain("thin_content");
    const noKeyword = evaluateArticleDraft(goodDraft({ targetKeyword: "meal prep" }));
    expect(noKeyword.warnings.map((w) => w.code)).toContain("target_keyword_missing");
    expect(noKeyword.metrics.readingEase).toBeGreaterThan(0);
    expect(() => assertArticleDraftPublishable(goodDraft({ body: "tiny" }))).toThrow(
      ValidationError,
    );
  });
});

describe("§21 CMS adapter registry + export fallbacks", () => {
  it("registers all adapters disabled/experimental except markdown+html export", () => {
    const adapters = listCmsAdapters();
    expect(adapters.map((a) => a.id)).toEqual([
      "framer", "wordpress", "shopify", "webflow", "ghost", "wix",
      "notion", "git", "webhook", "markdown", "html",
    ]);
    for (const adapter of adapters) {
      expect(adapter.livePublishingEnabled).toBe(false);
      if (adapter.id === "markdown" || adapter.id === "html") {
        expect(adapter.status).toBe("export_fallback_available");
        expect(adapter.exportEnabled).toBe(true);
      } else {
        expect(adapter.status).toBe("disabled_experimental");
        expect(adapter.experimental).toBe(true);
        expect(adapter.verified).toBe(false);
        expect(adapter.exportEnabled).toBe(false);
      }
    }
    expect(CMS_ADAPTER_REGISTRY).toHaveLength(11);
  });

  it("blocks live publishing and non-fallback exports", () => {
    expect(() => assertCmsAdapterCanPublishLive("wordpress")).toThrow(PolicyBlockedError);
    expect(() => assertCmsAdapterCanPublishLive("markdown")).toThrow(PolicyBlockedError);
    expect(() => exportArticle("shopify", { title: "T", body: "Body" })).toThrow(
      PolicyBlockedError,
    );
    expect(getCmsAdapter("ghost").label).toBe("Ghost");
  });

  it("renders a real markdown export with frontmatter and disclosure", () => {
    const exported = renderMarkdownExport({
      title: "Weekly Planning Basics",
      body: "Plan the week on Sunday evening.",
      excerpt: "A calm routine",
      tags: ["planning"],
      disclosureText: "Contains affiliate links.",
    });
    expect(exported.filename).toBe("weekly-planning-basics.md");
    expect(exported.publishedLive).toBe(false);
    expect(exported.content).toContain('title: "Weekly Planning Basics"');
    expect(exported.content).toContain("# Weekly Planning Basics");
    expect(exported.content).toContain("Disclosure: Contains affiliate links.");
    expect(exportArticle("markdown", { title: "T", body: "B" }).format).toBe("markdown");
  });

  it("renders escaped HTML with headings, lists, bold and safe links", () => {
    const exported = renderHtmlExport({
      title: 'Planning <script>alert(1)</script>',
      body: "## Steps\n- List **priorities**\n- Read [the guide](/guides/planning)\nIgnore [x](javascript:alert(1)) links.",
      excerpt: "A calm routine",
    });
    expect(exported.filename.endsWith(".html")).toBe(true);
    expect(exported.content).toContain("<h2>Steps</h2>");
    expect(exported.content).toContain("<strong>priorities</strong>");
    expect(exported.content).toContain('<a href="/guides/planning">the guide</a>');
    expect(exported.content).not.toContain("<script>alert(1)</script>");
    expect(exported.content).toContain("&lt;script&gt;");
    expect(exported.content).not.toContain('href="javascript:');
  });
});

describe("§22 publishing approval state machine", () => {
  function makeEngine() {
    let now = new Date("2026-12-22T12:00:00Z");
    const engine = new PublishingApprovalEngine({
      clock: { now: () => new Date(now.getTime()) },
      ids: sequentialIdGenerator(),
    });
    return {
      engine,
      advanceMinutes: (minutes: number) => {
        now = new Date(now.getTime() + minutes * 60_000);
      },
    };
  }
  const agent = { id: "agent-1", kind: "agent" as const };
  const human = { id: "owner-1", kind: "human" as const };

  function draftInReview(engine: PublishingApprovalEngine) {
    const record = engine.createDraft({
      businessId: BIZ,
      draftId: "draft-1",
      title: "Weekly Planning Basics",
      contentHash: "hash-v1",
      author: agent,
      holdMinutes: 30,
    });
    engine.submitForReview(record.id, agent);
    return record.id;
  }

  it("runs the full happy path with hold window and verification", () => {
    const { engine, advanceMinutes } = makeEngine();
    const id = draftInReview(engine);
    const approved = engine.approve(id, human);
    expect(approved.state).toBe("approved_hold");
    expect(approved.approvedBy).toBe("owner-1");
    expect(() => engine.markReady(id, human)).toThrow(/hold window/);
    advanceMinutes(31);
    expect(engine.markReady(id, human).state).toBe("ready_to_publish");
    const published = engine.recordPublished(id, human, "https://example.com/guides/planning");
    expect(published.state).toBe("published_unverified");
    const { record, verification } = engine.verifyPublished(id, human, {
      statusCode: 200,
      pageText: "Weekly Planning Basics — full article text",
    });
    expect(verification.verified).toBe(true);
    expect(record.state).toBe("published_verified");
    expect(record.history.map((event) => event.action)).toEqual([
      "create_draft",
      "submit_for_review",
      "approve",
      "hold_elapsed_ready",
      "record_published",
      "verify_published",
    ]);
  });

  it("requires a human approver; an agent cannot approve its own draft", () => {
    const { engine } = makeEngine();
    const id = draftInReview(engine);
    expect(() => engine.approve(id, agent)).toThrow(PolicyBlockedError);
    expect(() => engine.approve(id, { id: "agent-2", kind: "agent" })).toThrow(/human approver/);
    expect(engine.get(id).state).toBe("in_review");
  });

  it("rejects human self-approval and approval before review", () => {
    const { engine } = makeEngine();
    const record = engine.createDraft({
      businessId: BIZ,
      draftId: "draft-2",
      title: "T",
      contentHash: "h",
      author: human,
    });
    expect(() => engine.approve(record.id, { id: "owner-2", kind: "human" })).toThrow(
      ConflictError,
    );
    engine.submitForReview(record.id, human);
    expect(() => engine.approve(record.id, human)).toThrow(/own draft/);
    expect(engine.approve(record.id, { id: "owner-2", kind: "human" }).state).toBe(
      "approved_hold",
    );
  });

  it("forces revalidation when content is edited after approval", () => {
    const { engine, advanceMinutes } = makeEngine();
    const id = draftInReview(engine);
    engine.approve(id, human);
    const edited = engine.editContent(id, agent, { contentHash: "hash-v2" });
    expect(edited.state).toBe("needs_revalidation");
    expect(edited.approvedBy).toBeNull();
    expect(edited.holdUntil).toBeNull();
    advanceMinutes(60);
    expect(() => engine.markReady(id, human)).toThrow(ConflictError);
    engine.submitForReview(id, agent);
    expect(engine.approve(id, human).state).toBe("approved_hold");
  });

  it("sends edits during review back to draft; no-change edits keep state", () => {
    const { engine } = makeEngine();
    const id = draftInReview(engine);
    expect(engine.editContent(id, agent, { contentHash: "hash-v1" }).state).toBe("in_review");
    expect(engine.editContent(id, agent, { contentHash: "hash-v2" }).state).toBe("draft");
  });

  it("supports reject and cancel, and protects published records", () => {
    const { engine, advanceMinutes } = makeEngine();
    const rejectedId = draftInReview(engine);
    expect(engine.reject(rejectedId, human, "claims need sources").state).toBe("rejected");
    const cancelledId = draftInReview(engine);
    expect(engine.cancel(cancelledId, human, "no longer needed").state).toBe("cancelled");
    expect(() => engine.cancel(cancelledId, human, "again")).toThrow(ConflictError);

    const publishedId = draftInReview(engine);
    engine.approve(publishedId, human);
    advanceMinutes(31);
    engine.markReady(publishedId, human);
    engine.recordPublished(publishedId, human, "https://example.com/a");
    expect(() => engine.cancel(publishedId, human, "undo")).toThrow(ConflictError);
    expect(() => engine.editContent(publishedId, agent, { contentHash: "x" })).toThrow(
      ConflictError,
    );
  });

  it("keeps failed verification unverified and audits the failure", () => {
    const { engine, advanceMinutes } = makeEngine();
    const id = draftInReview(engine);
    engine.approve(id, human);
    advanceMinutes(31);
    engine.markReady(id, human);
    engine.recordPublished(id, human, "https://example.com/guides/planning");
    const { record, verification } = engine.verifyPublished(id, human, {
      statusCode: 404,
      pageText: "not found",
    });
    expect(verification.verified).toBe(false);
    expect(record.state).toBe("published_unverified");
    expect(record.history.at(-1)?.action).toBe("verification_failed");
  });

  it("verifyPublishedUrl is pure and checks URL, status, title and hash", () => {
    const ok = verifyPublishedUrl({
      expectedUrl: "https://example.com/guides/planning/",
      fetchedUrl: "https://example.com/guides/planning",
      statusCode: 200,
      pageText: "Weekly Planning Basics",
      expectedTitle: "Weekly Planning Basics",
      expectedContentHash: "abc",
      actualContentHash: "abc",
    });
    expect(ok.verified).toBe(true);
    const bad = verifyPublishedUrl({
      expectedUrl: "https://example.com/a",
      fetchedUrl: "https://example.com/b",
      statusCode: 500,
      expectedContentHash: "abc",
      actualContentHash: "xyz",
    });
    expect(bad.verified).toBe(false);
    expect(bad.checks).toMatchObject({ urlMatches: false, statusOk: false, hashMatches: false });
  });
});

describe("§23 AI visibility measurement", () => {
  const base = {
    businessId: BIZ,
    query: "best weekly planner",
    platform: "example-ai-search",
    measuredAt: "2026-12-22T10:00:00Z",
    mentioned: true,
    methodology: "Manual sample of 10 fresh sessions, logged verbatim",
    limitations: ["small sample", "answers vary by session and region"],
  };

  it("records observations with methodology, limitations and no guarantee", () => {
    const measurement = createAiVisibilityMeasurement({ ...base, observedPosition: 2, sampleSize: 10 });
    expect(measurement.status).toBe("recorded_observation");
    expect(measurement.placementGuarantee).toBe(false);
    expect(measurement.activation).toBe("unresolved_not_activated");
  });

  it("requires methodology and limitations and rejects guarantee claims", () => {
    expect(() => createAiVisibilityMeasurement({ ...base, methodology: " " })).toThrow(
      ValidationError,
    );
    expect(() => createAiVisibilityMeasurement({ ...base, limitations: [] })).toThrow(
      /limitation/,
    );
    expect(() =>
      createAiVisibilityMeasurement({ ...base, claimsGuaranteedPlacement: true }),
    ).toThrow(/never be guaranteed/);
  });

  it("summarizes mention rate over known observations only", () => {
    const summary = summarizeAiVisibility([
      createAiVisibilityMeasurement(base),
      createAiVisibilityMeasurement({ ...base, mentioned: false, query: "planner app" }),
      createAiVisibilityMeasurement({ ...base, mentioned: null, query: "planner tips" }),
    ]);
    expect(summary).toMatchObject({ total: 3, mentioned: 1, notMentioned: 1, unknown: 1 });
    expect(summary.mentionRate).toBe(0.5);
    expect(summary.placementGuarantee).toBe(false);
    expect(summarizeAiVisibility([]).mentionRate).toBeNull();
  });
});

describe("§24 search-data cost control", () => {
  it("blocks DataForSEO with zero/unapproved budget or unknown cost", () => {
    expect(evaluateSearchDataAccess({ provider: "dataforseo" }).allowed).toBe(false);
    expect(
      evaluateSearchDataAccess({
        provider: "dataforseo",
        budgetApproved: true,
        budgetMinor: 0,
        ownerApprovalRef: "owner:1",
        estimatedCostMinor: 100,
      }).reasons.join(" "),
    ).toContain("zero");
    expect(
      evaluateSearchDataAccess({
        provider: "dataforseo",
        budgetApproved: true,
        budgetMinor: 500,
        ownerApprovalRef: "owner:1",
        estimatedCostMinor: null,
      }).reasons.join(" "),
    ).toContain("unknown");
    expect(() => assertSearchDataAccess({ provider: "dataforseo" })).toThrow(BudgetPolicyError);
  });

  it("blocks DataForSEO over budget and allows a fully approved estimate", () => {
    const over = evaluateSearchDataAccess({
      provider: "dataforseo",
      budgetApproved: true,
      budgetMinor: 500,
      ownerApprovalRef: "owner:1",
      estimatedCostMinor: 900,
    });
    expect(over.allowed).toBe(false);
    const ok = evaluateSearchDataAccess({
      provider: "dataforseo",
      budgetApproved: true,
      budgetMinor: 500,
      ownerApprovalRef: "owner:1",
      estimatedCostMinor: 250,
    });
    expect(ok.allowed).toBe(true);
    expect(ok.providerCalled).toBe(false);
    expect(ok.coverageLabel).toContain("cost_gated");
  });

  it("labels first-party GSC/Bing as limited coverage and requires verified access", () => {
    const unverified = evaluateSearchDataAccess({ provider: "google_search_console" });
    expect(unverified.allowed).toBe(false);
    const verified = evaluateSearchDataAccess({
      provider: "bing_webmaster",
      firstPartyAccessVerified: true,
    });
    expect(verified.allowed).toBe(true);
    expect(verified.coverageLabel).toContain("limited_first_party_coverage");
    expect(evaluateSearchDataAccess({ provider: "manual_import" }).allowed).toBe(false);
    expect(
      evaluateSearchDataAccess({ provider: "manual_import", sourceLabel: "owner spreadsheet" })
        .allowed,
    ).toBe(true);
  });
});

describe("§24 OmniRoute adapter gate", () => {
  it("requires implemented + verified protocol translation for Anthropic upstream", () => {
    const notImplemented = evaluateOmniRouteSeoAdapter({
      providerId: "altorank-upstream",
      upstreamProtocol: "anthropic_messages",
      costBasis: "free",
    });
    expect(notImplemented.requiresProtocolTranslation).toBe(true);
    expect(notImplemented.allowed).toBe(false);
    expect(notImplemented.reasons.join(" ")).toContain("Anthropic-required");
    const unverified = evaluateOmniRouteSeoAdapter({
      providerId: "altorank-upstream",
      upstreamProtocol: "anthropic_messages",
      translationImplemented: true,
      costBasis: "free",
    });
    expect(unverified.allowed).toBe(false);
    const verified = evaluateOmniRouteSeoAdapter({
      providerId: "altorank-upstream",
      upstreamProtocol: "anthropic_messages",
      translationImplemented: true,
      translationVerified: true,
      costBasis: "free",
    });
    expect(verified.allowed).toBe(true);
    expect(verified.providerCalled).toBe(false);
  });

  it("needs no translation when protocols already match", () => {
    const decision = evaluateOmniRouteSeoAdapter({
      providerId: "native-free",
      upstreamProtocol: "omniroute_native",
      costBasis: "free",
    });
    expect(decision.requiresProtocolTranslation).toBe(false);
    expect(decision.allowed).toBe(true);
  });

  it("treats unknown cost as not free", () => {
    const decision = evaluateOmniRouteSeoAdapter({
      providerId: "mystery",
      upstreamProtocol: "omniroute_native",
      costBasis: "unknown",
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reasons.join(" ")).toContain("not free");
    expect(() =>
      assertOmniRouteSeoAdapter({
        providerId: "mystery",
        upstreamProtocol: "omniroute_native",
        costBasis: "unknown",
      }),
    ).toThrow(BudgetPolicyError);
  });

  it("keeps paid fallback off by default and gates it when enabled", () => {
    const paidBase = {
      providerId: "paid-model",
      upstreamProtocol: "omniroute_native" as const,
      costBasis: "paid" as const,
      estimatedCostMinor: 100,
      budgetApproved: true,
      budgetMinor: 500,
      ownerApprovalRef: "owner:1",
      freeRouteUnavailableReason: "free route returned errors in sandbox test",
    };
    const off = evaluateOmniRouteSeoAdapter(paidBase);
    expect(off.paidFallbackEnabled).toBe(false);
    expect(off.allowed).toBe(false);
    const on = evaluateOmniRouteSeoAdapter({ ...paidBase, paidFallbackEnabled: true });
    expect(on.allowed).toBe(true);
    const overBudget = evaluateOmniRouteSeoAdapter({
      ...paidBase,
      paidFallbackEnabled: true,
      estimatedCostMinor: 900,
    });
    expect(overBudget.allowed).toBe(false);
    const noFreeReason = evaluateOmniRouteSeoAdapter({
      ...paidBase,
      paidFallbackEnabled: true,
      freeRouteUnavailableReason: undefined,
    });
    expect(noFreeReason.allowed).toBe(false);
  });
});

describe("venturesSeoCounts", () => {
  it("derives counts from the registries", () => {
    const counts = venturesSeoCounts();
    expect(counts.cmsAdapters).toBe(11);
    expect(counts.cmsDisabledExperimental).toBe(9);
    expect(counts.cmsExportFallbacks).toBe(2);
    expect(counts.cmsLivePublishingEnabled).toBe(0);
    expect(counts.readinessChecks).toBe(WEBSITE_READINESS_CHECKS.length);
    expect(counts.searchDataProviders).toBe(4);
    expect(counts.searchIntents).toBe(4);
    expect(counts.publishingStates).toBe(9);
    expect(counts.altoRankAdapterEnabled).toBe(0);
    expect(counts.aiVisibilityActivated).toBe(0);
  });
});
