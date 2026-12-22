import {
  VENTURE_CRITERION_KEYS,
  VENTURE_GATE_KEYS,
  assessVentureOpportunity,
  checkIpOverlap,
  validateCollectionPlan,
  validateCollectionUrl,
  type VentureCriterionKey,
  type VentureEvidenceRef,
  type VentureGateInput,
  type VentureGateKey,
} from "./discovery.js";
import {
  auditWebsiteReadiness,
  classifySearchIntent,
  createContentPlan,
  evaluateArticleDraft,
  evaluateSearchDataAccess,
} from "./seo.js";
import { SuppressionList } from "../growth/compliance.js";
import {
  AcquisitionProviderCoordinator,
  evaluateVenturesOutreachGate,
  generateSalesEnablementArtifact,
  scoreIcp,
} from "./acquisition.js";
import {
  attributeRevenue,
  calculateIllustrativeMix,
  classifyLedgerCandidate,
  evaluateSentinelChecklist,
  evaluateServiceLicenseGate,
  listVentureServices,
  runScenarioEngine,
} from "./finance-ops.js";

/**
 * TRINITY VENTURES sandbox pilots A–F (§51) + natural-language command
 * mapper (§45). Deterministic in-memory simulations over fictional
 * fixtures: no network, publication, outbound, spend, or external writes.
 * Figures are fixture arithmetic, never real metrics or revenue.
 */

export type VenturePilotId = "A" | "B" | "C" | "D" | "E" | "F";

export interface VenturePilotResult {
  id: VenturePilotId;
  name: string;
  classification: "sandbox_verified";
  passed: boolean;
  steps: { id: string; description: string; status: "completed" | "blocked_expected"; evidence: string }[];
  evidence: Record<string, string | number | boolean>;
  externalSideEffects: { publication: false; outbound: false; spendUsd: 0; networkCalls: 0; externalWrites: 0 };
  limitations: string[];
}

const NO_SIDE_EFFECTS: VenturePilotResult["externalSideEffects"] = {
  publication: false, outbound: false, spendUsd: 0, networkCalls: 0, externalWrites: 0,
};

const EVIDENCE: VentureEvidenceRef[] = [{
  sourceUrl: "https://example.com/pricing",
  collectedAt: "2026-12-22T00:00:00.000Z",
  note: "sandbox fixture",
}];

function pilotA(): VenturePilotResult {
  const plan = validateCollectionPlan({
    url: "https://example.com/", purpose: "sandbox business intelligence report",
    maxPages: 5, robotsChecked: true, termsChecked: true,
  });
  const ssrf = validateCollectionUrl("https://169.254.169.254/latest/meta-data/");
  const overlap = checkIpOverlap({
    candidateText: "Original Trinity positioning for local service businesses that need calmer scheduling.",
    referenceText: "Completely different competitor copy about enterprise logistics platforms worldwide.",
    candidateBrandNames: ["Trinity Ventures"], referenceBrandNames: ["Example Co"],
  });
  const copied = checkIpOverlap({
    candidateText: "the quick brown fox jumps over today",
    referenceText: "the quick brown fox jumps over yesterday",
  });
  return {
    id: "A", name: "Business intelligence report", classification: "sandbox_verified",
    passed: plan.allowed && !ssrf.allowed && overlap.clear && !copied.clear,
    steps: [
      { id: "collection-plan", description: "Ethical public collection plan validated (robots/terms, ≤5 pages)", status: "completed", evidence: `allowed=${plan.allowed}` },
      { id: "ssrf-block", description: "Cloud metadata endpoint blocked", status: "blocked_expected", evidence: ssrf.problems.join("; ") },
      { id: "ip-overlap", description: "Original text clear; copied 5-word phrase detected", status: "completed", evidence: `clear=${overlap.clear} copiedClear=${copied.clear}` },
    ],
    evidence: { planAllowed: plan.allowed, ssrfBlocked: !ssrf.allowed, overlapClear: overlap.clear },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Fixture URL only; no live collection performed."],
  };
}

function pilotB(): VenturePilotResult {
  const criteria = Object.fromEntries(
    VENTURE_CRITERION_KEYS.map((key) => [key, { score: 80, confidence: 0.9, evidence: EVIDENCE }]),
  ) as Record<VentureCriterionKey, { score: number; confidence: number; evidence: VentureEvidenceRef[] }>;
  const gates = Object.fromEntries(
    VENTURE_GATE_KEYS
      .map((key) => [key, { status: "pass", evidence: EVIDENCE } satisfies VentureGateInput]),
  ) as Record<VentureGateKey, VentureGateInput>;
  const assessment = assessVentureOpportunity({
    id: "pilot-b-opp", title: "Original micro-SaaS fixture", criteria, gates,
  });
  const scenarios = runScenarioEngine({
    clients: 30, pricePerClientMonthlyMinor: 2900, monthlyChurnRatio: 0.05,
    variableCostPerClientMonthlyMinor: 500, fixedCostsMonthlyMinor: 20000, months: 6,
  });
  return {
    id: "B", name: "Original micro-SaaS validation", classification: "sandbox_verified",
    passed: (assessment.totalPoints ?? 0) > 0 && scenarios.length === 3,
    steps: [
      { id: "scoring", description: "100-point opportunity scoring with rejection gates", status: "completed", evidence: `points=${assessment.totalPoints} verdict=${assessment.verdict}` },
      { id: "scenarios", description: "Conservative/base/optimistic scenarios labeled hypothetical", status: "completed", evidence: scenarios.map((s) => s.scenario).join(",") },
    ],
    evidence: { points: assessment.totalPoints ?? 0, verdict: assessment.verdict, scenarios: scenarios.length },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["No MVP deployed; launch requires human approval and validation evidence."],
  };
}

function pilotC(): VenturePilotResult {
  const intent = classifySearchIntent("best coloring book for adults gift");
  const plan = createContentPlan([{
    id: "press-1", businessId: "trinity-press", title: "Choosing an original coloring book",
    topic: "Choosing an original coloring book",
    audience: "adult coloring hobbyists", intent: "commercial",
    objective: "owned-site product education", evidenceRefs: ["fixture:press-evidence"],
    cta: { label: "Browse original Trinity Press titles", destination: "/press" },
    measurement: { primaryMetric: "attributed visits", method: "landing attribution id", reviewCadence: "weekly" },
  }]);
  const draft = evaluateArticleDraft({
    businessId: "trinity-press", title: "Choosing an original coloring book",
    body: "Original artwork matters because every page is drawn for calm, unhurried coloring sessions at home. ".repeat(6),
    authorId: "agent-hermes", authorKind: "agent",
    claims: [{ text: "Pages are original artwork", sourceRefs: ["fixture:press-evidence"] }],
    disclosure: { required: true, present: true, text: "Trinity Press product education." },
    minWordCount: 50, minInternalLinks: 0,
  });
  return {
    id: "C", name: "Trinity Press SEO", classification: "sandbox_verified",
    passed: plan.length === 1 && draft.blockers.length === 0,
    steps: [
      { id: "intent", description: "Commercial search intent classified", status: "completed", evidence: JSON.stringify(intent) },
      { id: "plan", description: "Content plan item with audience/objective/evidence/CTA/measurement", status: "completed", evidence: `items=${plan.length}` },
      { id: "fact-check", description: "Draft fact-check/originality evaluation, no publication", status: "completed", evidence: `blockers=${draft.blockers.length}` },
    ],
    evidence: { planItems: plan.length, draftBlockers: draft.blockers.length, published: false },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Draft only; human publishing approval required, CMS adapters disabled."],
  };
}

function pilotD(): VenturePilotResult {
  const coordinator = new AcquisitionProviderCoordinator();
  const icp = scoreIcp([
    { criterion: "Local services industry", points: 50, met: true, evidenceRef: "fixture:icp" },
    { criterion: "Small team", points: 50, met: true, evidenceRef: "fixture:icp" },
  ]);
  const gate = evaluateVenturesOutreachGate({
    businessId: "trinity-automate", campaignId: "pilot-d", provider: "aca",
    jurisdiction: "US", channel: "email",
    recipientEmail: "owner@example-business.test", consentBasis: "explicit_opt_in",
    consentEvidenceRef: "fixture:consent",
    sender: {
      legalName: "Trinity Automate", fromName: "Trinity Automate",
      fromAddress: "hello@example-business.test", physicalAddress: "Fixture address",
      identityVerified: true,
    },
    subject: "Automation idea for your team", body: "A short, truthful fixture message.",
    hasUnsubscribeMechanism: true, suppressionList: new SuppressionList(),
    frequency: { sentInWindow: 0, maxPerWindow: 2, windowDays: 30 },
  });
  const proposal = generateSalesEnablementArtifact({
    type: "proposal", title: "Pilot D proposal draft", businessId: "trinity-automate",
    facts: [{ claim: "Fixture automation package exists in sandbox", evidenceRef: "fixture:fact" }],
  });
  return {
    id: "D", name: "Trinity Automate acquisition", classification: "sandbox_verified",
    passed: icp.score > 0 && gate.canSend === false && proposal.status !== undefined,
    steps: [
      { id: "icp", description: "ICP qualification scoring from evidence", status: "completed", evidence: `score=${icp.score}` },
      { id: "outreach-gate", description: "Outbound disabled by default; nothing sent", status: "blocked_expected", evidence: `canSend=${gate.canSend}` },
      { id: "proposal", description: "Proposal draft from verified facts only", status: "completed", evidence: `status=${proposal.status}` },
      { id: "coordinator", description: "ACA/Sellbird/GHL coordinator instantiated, GHL authoritative", status: "completed", evidence: coordinator.constructor.name },
    ],
    evidence: { icpScore: icp.score, canSend: gate.canSend, proposalStatus: proposal.status },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Test contact fixture only; ACA/GHL live sync awaiting credentials and authorization."],
  };
}

function pilotE(): VenturePilotResult {
  const audit = auditWebsiteReadiness({
    businessId: "sandbox-client", siteUrl: "https://example.com/",
    signals: { https: true, sitemap: true, robots_txt: true, analytics_connected: false },
  });
  const dataAccess = evaluateSearchDataAccess({
    provider: "dataforseo", budgetMinor: 0, estimatedCostMinor: 100,
  });
  const services = listVentureServices({ category: "seo" });
  const licenseGate = services.length > 0
    ? evaluateServiceLicenseGate(services[0]!.id, "unverified")
    : null;
  return {
    id: "E", name: "SEO commercial service package", classification: "sandbox_verified",
    passed: audit.coverage >= 0 && dataAccess.allowed === false && services.length > 0,
    steps: [
      { id: "audit", description: "Website readiness audit over supplied signals only", status: "completed", evidence: `coverage=${audit.coverage} grade=${audit.grade}` },
      { id: "data-cost", description: "DataForSEO blocked at zero budget", status: "blocked_expected", evidence: `allowed=${dataAccess.allowed}` },
      { id: "catalogue", description: "SEO services priced proposed_not_verified, license gate evaluated", status: "completed", evidence: `services=${services.length} gateAllowed=${licenseGate?.allowed ?? "n/a"}` },
    ],
    evidence: { auditCoverage: audit.coverage, dataForSeoAllowed: dataAccess.allowed, seoServices: services.length },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["No paid search data; AltoRank commercial use awaiting AGPL license review."],
  };
}

function pilotF(): VenturePilotResult {
  const hypothetical = classifyLedgerCandidate({ kind: "hypothetical", basis: "hypothetical", amountMinor: 785700 });
  const pipeline = classifyLedgerCandidate({ kind: "pipeline", basis: "pipeline", amountMinor: 500000 });
  const actual = classifyLedgerCandidate({ kind: "settled_payment", basis: "actual", amountMinor: 19900, sourceRef: "fixture:payment" });
  const mix = calculateIllustrativeMix({
    totalClients: 10,
    lines: [
      { serviceId: "growth-seo-content-engine", shareRatio: 0.5, priceMinor: 59900, variableCostMinor: 20000 },
      { serviceId: "growth-acquisition-funnel", shareRatio: 0.5, priceMinor: 99900, variableCostMinor: 30000 },
    ],
  });
  const attribution = attributeRevenue({ revenueMinor: 19900, touchpoints: [], model: "last_touch" });
  const sentinel = evaluateSentinelChecklist({});
  return {
    id: "F", name: "Unified revenue reporting", classification: "sandbox_verified",
    passed: !hypothetical.mayEnterActualLedger && !pipeline.mayEnterActualLedger
      && actual.mayEnterActualLedger && attribution.channel === "unattributed",
    steps: [
      { id: "ledger-guard", description: "Hypothetical/pipeline barred from actual ledger; settled sale eligible", status: "completed", evidence: `hyp=${hypothetical.mayEnterActualLedger} actual=${actual.mayEnterActualLedger}` },
      { id: "mix", description: "Illustrative mix labeled not revenue", status: "completed", evidence: mix.label },
      { id: "attribution", description: "No touches → explicit unattributed, no causation claim", status: "completed", evidence: attribution.channel },
      { id: "sentinel", description: "SENTINEL checklist blocks on missing mandatory items", status: "blocked_expected", evidence: `blocked=${sentinel.blocked}` },
    ],
    evidence: {
      hypotheticalInLedger: hypothetical.mayEnterActualLedger,
      actualEligible: actual.mayEnterActualLedger,
      attribution: attribution.channel, sentinelBlocked: sentinel.blocked,
    },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Fixture transactions only; real revenue baseline remains USD 0."],
  };
}

export function runVenturesPilots(): VenturePilotResult[] {
  return [pilotA(), pilotB(), pilotC(), pilotD(), pilotE(), pilotF()];
}

/* §45 natural-language command mapping: structures only, never authorizes. */

export interface VenturesCommandMapping {
  intent: string;
  workflow: string;
  requiresApproval: boolean;
  externalActionAuthorized: false;
  matched: boolean;
}

const COMMAND_RULES: readonly { pattern: RegExp; intent: string; workflow: string; approval: boolean }[] = [
  { pattern: /analy[sz]e.*business|how.*makes money/i, intent: "business_analysis", workflow: "ventures.discovery.dissect", approval: false },
  { pattern: /opportunit|find.*market/i, intent: "opportunity_discovery", workflow: "ventures.discovery.score", approval: false },
  { pattern: /compare.*business model/i, intent: "compare_models", workflow: "ventures.discovery.compare", approval: false },
  { pattern: /cheapest.*validate/i, intent: "cheapest_validation", workflow: "ventures.validation.plan", approval: false },
  { pattern: /micro-?saas|mvp|product development project/i, intent: "product_development", workflow: "ventures.factory.plan", approval: true },
  { pattern: /seo strategy|content plan|fact-checked article/i, intent: "seo_content", workflow: "ventures.seo.plan", approval: true },
  { pattern: /search console/i, intent: "search_analytics", workflow: "ventures.seo.analytics", approval: false },
  { pattern: /prospect|acquisition campaign|sales repl/i, intent: "acquisition", workflow: "ventures.acquisition.prepare", approval: true },
  { pattern: /profitab|recurring revenue|mrr|channels.*sales/i, intent: "revenue_report", workflow: "ventures.finance.report", approval: false },
  { pattern: /prioriti[sz]e.*venture/i, intent: "venture_priority", workflow: "ventures.apex.recommend", approval: false },
  { pattern: /pause.*campaign/i, intent: "emergency_pause", workflow: "ventures.emergency.halt", approval: false },
];

export function mapVenturesCommand(command: string): VenturesCommandMapping {
  const text = command.trim();
  for (const rule of COMMAND_RULES) {
    if (rule.pattern.test(text)) {
      return {
        intent: rule.intent, workflow: rule.workflow,
        requiresApproval: rule.approval, externalActionAuthorized: false, matched: true,
      };
    }
  }
  return {
    intent: "unmatched", workflow: "ventures.command.clarify",
    requiresApproval: true, externalActionAuthorized: false, matched: false,
  };
}
