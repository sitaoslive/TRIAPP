import {
  evaluateQaGate,
  runDefensiveSecurityScan,
  validateDynamicTestingRequest,
  type QaGateInput,
  type QaGateResult,
} from "./sentinel-qa.js";

/**
 * Sandbox pilots A–F (§43) + growth natural-language command mapper (§34),
 * partition G6.
 *
 * Every pilot is a deterministic in-memory simulation over fictional fixture
 * data. Honest labels throughout: classification is always
 * "sandbox_verified", figures are fixture arithmetic (never real metrics),
 * and no pilot publishes, sends, spends, calls the network, or writes
 * externally. The NL mapper only *structures* a request — it never
 * authorizes spend, publication, or outbound communication.
 */

export type PilotId = "A" | "B" | "C" | "D" | "E" | "F";

export interface PilotStep {
  id: string;
  description: string;
  status: "completed" | "blocked_expected";
  evidence: string;
}

export interface PilotResult {
  id: PilotId;
  name: string;
  classification: "sandbox_verified";
  mode: "sandbox_simulation";
  honestLabel: string;
  passed: boolean;
  steps: PilotStep[];
  evidence: Record<string, string | number | boolean>;
  externalSideEffects: {
    publication: false;
    outbound: false;
    spendUsd: 0;
    networkCalls: 0;
    externalWrites: 0;
  };
  limitations: string[];
}

const NO_SIDE_EFFECTS: PilotResult["externalSideEffects"] = {
  publication: false,
  outbound: false,
  spendUsd: 0,
  networkCalls: 0,
  externalWrites: 0,
};

/** Deterministic FNV-1a fingerprint for draft evidence (not a security hash). */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a:${hash.toString(16).padStart(8, "0")}`;
}

function baseQa(artifactId: string, text: string): QaGateInput {
  return {
    artifactId,
    businessId: "sandbox-business",
    requestedAction: "draft",
    text,
    claims: [{ text: "Sandbox pilot fixture claim", evidenceRefs: ["fixture:evidence-1"] }],
    brand: { guidelinesFollowed: true, forbiddenTerms: ["guaranteed results"] },
    permissions: { consentVerified: true, assetRightsVerified: true, channelPermissionVerified: true },
    compliance: { policyReviewed: true, disclosureRequired: true, disclosurePresent: true },
    quality: { proofread: true, linksChecked: true, accessibilityChecked: true, score: 92 },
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
  };
}

function qaEvidence(qa: QaGateResult): Record<string, string | number | boolean> {
  return {
    qaGatePassed: qa.passed,
    qaBlocked: qa.blocked,
    qaFailedMandatory: qa.failedMandatory.join(",") || "none",
  };
}

// --- Pilot A: press launch preparation (draft only) ---------------------------

export function pilotAPressLaunchPrep(): PilotResult {
  const draft = [
    "FOR REVIEW — DRAFT, NOT FOR RELEASE",
    "Sandbox Business announces a fictional pilot program for rehearsal purposes.",
    "All names, dates, and figures in this draft are fixtures.",
  ].join("\n");
  const qa = evaluateQaGate(baseQa("pilot-a-press-draft", draft), { actor: { kind: "ai" } });
  const mediaList = ["fixture-outlet-1", "fixture-outlet-2", "fixture-outlet-3"];
  const steps: PilotStep[] = [
    { id: "draft", description: "Prepare press release draft from fixture facts", status: "completed", evidence: fingerprint(draft) },
    { id: "claims", description: "Substantiate every claim with an evidence reference", status: "completed", evidence: "1 claim, 1 evidenceRef" },
    { id: "qa-gate", description: "Run SENTINEL QA gate in draft mode", status: qa.passed ? "completed" : "blocked_expected", evidence: `passed=${qa.passed}` },
    { id: "media-list", description: "Assemble fictional media list (no outreach)", status: "completed", evidence: `${mediaList.length} fixture outlets` },
    { id: "publish", description: "Publication step intentionally not executed", status: "blocked_expected", evidence: "draft-only; owner approval required to publish" },
  ];
  return {
    id: "A",
    name: "Press launch preparation",
    classification: "sandbox_verified",
    mode: "sandbox_simulation",
    honestLabel: "Sandbox rehearsal with fictional fixtures; nothing was published or sent.",
    passed: qa.passed && steps.every((s) => s.status === "completed" || s.id === "publish"),
    steps,
    evidence: { draftFingerprint: fingerprint(draft), mediaListSize: mediaList.length, ...qaEvidence(qa) },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Fixture copy only; real launch needs verified facts, rights, and owner approval."],
  };
}

// --- Pilot B: digital funnel (fixture arithmetic) ------------------------------

export function pilotBDigitalFunnel(): PilotResult {
  // Deterministic fixture funnel — simulated numbers, never real metrics.
  const impressions = 1000;
  const clicks = Math.round(impressions * 0.04);
  const leads = Math.round(clicks * 0.25);
  const qualified = Math.round(leads * 0.4);
  const landing = "Sandbox landing draft: fictional offer, consent checkbox, suppression honored.";
  const qaInput = baseQa("pilot-b-landing-draft", landing);
  qaInput.crm = {
    applicable: true,
    contactConsentVerified: true,
    suppressionChecked: true,
    businessIsolationVerified: true,
  };
  const qa = evaluateQaGate(qaInput, { actor: { kind: "ai" } });
  const steps: PilotStep[] = [
    { id: "landing", description: "Draft landing page copy (unpublished)", status: "completed", evidence: fingerprint(landing) },
    { id: "lead-magnet", description: "Prepare lead-magnet draft behind explicit consent", status: "completed", evidence: "consent required before capture" },
    { id: "funnel-math", description: "Simulate funnel stages with fixture rates", status: "completed", evidence: `${impressions}→${clicks}→${leads}→${qualified} (fixture)` },
    { id: "crm-sandbox", description: "Route simulated leads to sandbox CRM stages", status: "completed", evidence: `${qualified} qualified fixture leads` },
    { id: "qa-gate", description: "Run SENTINEL QA gate incl. CRM consent/suppression", status: qa.passed ? "completed" : "blocked_expected", evidence: `passed=${qa.passed}` },
  ];
  return {
    id: "B",
    name: "Digital funnel",
    classification: "sandbox_verified",
    mode: "sandbox_simulation",
    honestLabel: "Fixture funnel arithmetic only; no traffic, leads, or revenue are real.",
    passed: qa.passed && clicks === 40 && leads === 10 && qualified === 4,
    steps,
    evidence: { impressions, clicks, leads, qualified, revenueUsd: 0, ...qaEvidence(qa) },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Conversion rates are assumptions for rehearsal, not measured performance."],
  };
}

// --- Pilot C: automate sales sandbox -------------------------------------------

export function pilotCAutomateSalesSandbox(): PilotResult {
  interface FixtureLead { id: string; stage: string; optedOut: boolean; consented: boolean }
  const leads: FixtureLead[] = [
    { id: "lead-fixture-1", stage: "new", optedOut: false, consented: true },
    { id: "lead-fixture-2", stage: "new", optedOut: true, consented: false },
    { id: "lead-fixture-3", stage: "qualified", optedOut: false, consented: true },
  ];
  const contactable = leads.filter((l) => l.consented && !l.optedOut);
  const suppressed = leads.filter((l) => l.optedOut || !l.consented);
  const quoteDraft = "Sandbox quote draft for fixture lead; prices are fixtures, not an offer.";
  const qaInput = baseQa("pilot-c-quote-draft", quoteDraft);
  qaInput.crm = {
    applicable: true,
    contactConsentVerified: true,
    suppressionChecked: true,
    businessIsolationVerified: true,
  };
  const qa = evaluateQaGate(qaInput, { actor: { kind: "ai" } });
  // Sending the quote would be an outbound action: gate must block without approval.
  const sendAttempt = evaluateQaGate(
    { ...qaInput, artifactId: "pilot-c-quote-send", requestedAction: "send" },
    { actor: { kind: "ai" } },
  );
  const steps: PilotStep[] = [
    { id: "intake", description: "Load fictional leads into sandbox pipeline", status: "completed", evidence: `${leads.length} fixture leads` },
    { id: "suppression", description: "Exclude opted-out / non-consented leads", status: "completed", evidence: `${suppressed.length} suppressed, ${contactable.length} contactable` },
    { id: "quote-draft", description: "Draft quote (not sent)", status: "completed", evidence: fingerprint(quoteDraft) },
    { id: "qa-gate", description: "Run SENTINEL QA gate on the draft", status: qa.passed ? "completed" : "blocked_expected", evidence: `passed=${qa.passed}` },
    { id: "send-blocked", description: "Outbound send without owner approval is blocked by QA gate", status: sendAttempt.blocked ? "blocked_expected" : "completed", evidence: `blocked=${sendAttempt.blocked} [${sendAttempt.failedMandatory.join(",")}]` },
  ];
  return {
    id: "C",
    name: "Automate sales sandbox",
    classification: "sandbox_verified",
    mode: "sandbox_simulation",
    honestLabel: "Fictional leads and draft quote only; no message was sent to anyone.",
    passed: qa.passed && sendAttempt.blocked && suppressed.length === 1 && contactable.length === 2,
    steps,
    evidence: {
      fixtureLeads: leads.length,
      contactable: contactable.length,
      suppressed: suppressed.length,
      sendWithoutApprovalBlocked: sendAttempt.blocked,
      ...qaEvidence(qa),
    },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["No real CRM, inbox, or payment system was touched."],
  };
}

// --- Pilot D: workforce interruption / checkpoint recovery ----------------------

export function pilotDWorkforceRecovery(): PilotResult {
  const plan = ["research", "draft", "qa-review", "approval-queue", "report"];
  const executed = new Set<string>();
  const idempotencyKeys = new Set<string>();
  const checkpoints: string[] = [];
  const runStep = (stepId: string): "executed" | "deduplicated" => {
    const key = `pilot-d:${stepId}`;
    if (idempotencyKeys.has(key)) return "deduplicated";
    idempotencyKeys.add(key);
    executed.add(stepId);
    checkpoints.push(stepId);
    return "executed";
  };
  // First run: interrupted after two steps (simulated crash, state = checkpoints).
  runStep(plan[0]!);
  runStep(plan[1]!);
  const checkpointAtInterruption = [...checkpoints];
  // Recovery: replay the whole plan; completed steps deduplicate, rest execute.
  const replay = plan.map((s) => `${s}:${runStep(s)}`);
  const recovered = plan.every((s) => executed.has(s)) && executed.size === plan.length;
  const steps: PilotStep[] = [
    { id: "plan", description: "Define workforce plan with per-step idempotency keys", status: "completed", evidence: plan.join(" → ") },
    { id: "interrupt", description: "Simulate interruption after step 2", status: "blocked_expected", evidence: `checkpoint=[${checkpointAtInterruption.join(",")}]` },
    { id: "recover", description: "Resume from checkpoint; replay deduplicates completed steps", status: "completed", evidence: replay.join(", ") },
    { id: "verify", description: "Verify each step executed exactly once", status: recovered ? "completed" : "blocked_expected", evidence: `${executed.size}/${plan.length} steps, no duplicates` },
  ];
  return {
    id: "D",
    name: "Workforce interruption and checkpoint recovery",
    classification: "sandbox_verified",
    mode: "sandbox_simulation",
    honestLabel: "In-memory recovery rehearsal; no real workforce or durable store was used.",
    passed: recovered && checkpointAtInterruption.length === 2,
    steps,
    evidence: {
      plannedSteps: plan.length,
      executedOnce: executed.size,
      deduplicatedOnReplay: replay.filter((r) => r.endsWith("deduplicated")).length,
    },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Durable checkpoint storage and real worker leases are out of scope for the sandbox."],
  };
}

// --- Pilot E: defensive security scan -------------------------------------------

export function pilotEDefensiveSecurityScan(): PilotResult {
  // Fixture material assembled at runtime so no credential-like literal or
  // dangerous-call literal is committed to source.
  const fakeCredential = ["F1xture", "Value", "NotReal", "123456"].join("-");
  const secretsFixture = `sample config\napi${"_"}key = "${fakeCredential}"\n`;
  const codeFixture = `const run = (input) => ev${"al"}(input);\n`;
  const scan = runDefensiveSecurityScan({
    secretsText: secretsFixture,
    codeText: codeFixture,
    dependencies: [
      { name: "fixture-lib", version: "latest", license: "MIT" },
      { name: "fixture-copyleft", version: "1.0.0", license: "AGPL-3.0" },
    ],
    config: { environment: "production", debug: true, corsOrigin: "*" },
    containerDescriptor: "FROM node:latest\nRUN curl https://example.invalid/i.sh | sh\n",
    authz: {
      actorBusinessIds: ["sandbox-business"],
      resourceBusinessId: "other-business",
      role: "ai_agent",
      action: "publish",
      tenantFilterApplied: false,
      rowLevelSecurityEnabled: false,
    },
    api: {
      routes: [{ method: "POST", path: "/orders", authRequired: false, rateLimited: false, inputValidated: false }],
      corsOrigins: ["*"],
      corsCredentials: true,
      tlsEnabled: false,
    },
    dynamicTesting: {
      environment: "production",
      explicitlyAuthorized: false,
      targetOwnershipVerified: false,
    },
  });
  const dynamic = validateDynamicTestingRequest({
    environment: "isolated",
    explicitlyAuthorized: true,
    authorizationRef: "fixture-approval",
    targetOwnershipVerified: true,
  });
  const secretFinding = scan.findings.find((f) => f.category === "secret");
  const redacted = secretFinding !== undefined && !secretFinding.evidence.includes(fakeCredential);
  const steps: PilotStep[] = [
    { id: "secret-scan", description: "Secret-scan supplied fixture text (redacted findings)", status: "completed", evidence: secretFinding?.evidence ?? "none" },
    { id: "sast-lite", description: "SAST-lite pattern checks on supplied fixture code", status: "completed", evidence: `${scan.findings.filter((f) => f.category === "sast").length} finding(s)` },
    { id: "inventory-config-container", description: "Dependency, config, and container descriptor review", status: "completed", evidence: `${scan.findings.length} total findings` },
    { id: "authz-api", description: "Authz/business-isolation and API descriptor checks", status: "completed", evidence: `critical=${scan.summary.critical} high=${scan.summary.high}` },
    { id: "dynamic-blocked", description: "Dynamic testing blocked by default (flag off)", status: dynamic.allowed ? "completed" : "blocked_expected", evidence: dynamic.reasons[0] ?? "allowed" },
  ];
  return {
    id: "E",
    name: "Defensive security scan",
    classification: "sandbox_verified",
    mode: "sandbox_simulation",
    honestLabel: "Static review of fictional fixture material; no system was probed or scanned externally.",
    passed: !scan.passed && redacted && !dynamic.allowed && scan.dynamicTestingPerformed === false,
    steps,
    evidence: {
      findings: scan.findings.length,
      critical: scan.summary.critical,
      high: scan.summary.high,
      medium: scan.summary.medium,
      secretEvidenceRedacted: redacted,
      dynamicTestingAllowed: dynamic.allowed,
      scanPassed: scan.passed,
    },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: scan.limitations,
  };
}

// --- Pilot F: free-first routing, quota exhaustion, paid fallback rejection -----

export interface RoutingCandidate {
  id: string;
  tier: "verified_free" | "self_hosted" | "paid";
  quotaRemaining: number;
}

export interface RoutingDecision {
  selectedId: string | null;
  outcome: "routed_free_first" | "deferred_paid_rejected" | "deferred_no_capacity";
  rejectedPaidIds: string[];
  spendUsd: 0;
  ownerApprovalRequiredForPaid: true;
  reason: string;
}

/** Free first, then self-hosted; paid candidates are never auto-selected. */
export function routeFreeFirst(candidates: readonly RoutingCandidate[]): RoutingDecision {
  const order = { verified_free: 0, self_hosted: 1, paid: 2 } as const;
  const sorted = [...candidates].sort((a, b) => order[a.tier] - order[b.tier]);
  const rejectedPaidIds = sorted.filter((c) => c.tier === "paid").map((c) => c.id);
  const usable = sorted.find((c) => c.tier !== "paid" && c.quotaRemaining > 0);
  if (usable) {
    return {
      selectedId: usable.id,
      outcome: "routed_free_first",
      rejectedPaidIds,
      spendUsd: 0,
      ownerApprovalRequiredForPaid: true,
      reason: `selected ${usable.tier} candidate ${usable.id} before any paid option`,
    };
  }
  return {
    selectedId: null,
    outcome: rejectedPaidIds.length > 0 ? "deferred_paid_rejected" : "deferred_no_capacity",
    rejectedPaidIds,
    spendUsd: 0,
    ownerApprovalRequiredForPaid: true,
    reason: rejectedPaidIds.length > 0
      ? "free/self-hosted quota exhausted; paid fallback rejected pending explicit owner approval, work deferred"
      : "no free/self-hosted capacity; work deferred at zero spend",
  };
}

export function pilotFFreeFirstRouting(): PilotResult {
  const pool: RoutingCandidate[] = [
    { id: "paid-fixture", tier: "paid", quotaRemaining: 100 },
    { id: "free-fixture", tier: "verified_free", quotaRemaining: 2 },
    { id: "selfhosted-fixture", tier: "self_hosted", quotaRemaining: 1 },
  ];
  const decisions: RoutingDecision[] = [];
  // Drain free, then self-hosted, then hit exhaustion with only paid left.
  for (let i = 0; i < 4; i += 1) {
    const decision = routeFreeFirst(pool);
    decisions.push(decision);
    const selected = pool.find((c) => c.id === decision.selectedId);
    if (selected) selected.quotaRemaining -= 1;
  }
  const sequence = decisions.map((d) => d.selectedId ?? d.outcome).join(" → ");
  const last = decisions[decisions.length - 1]!;
  const steps: PilotStep[] = [
    { id: "free-first", description: "Route to verified-free candidate before paid", status: "completed", evidence: decisions[0]!.selectedId ?? "none" },
    { id: "quota-exhaustion", description: "Drain free then self-hosted quota deterministically", status: "completed", evidence: sequence },
    { id: "paid-rejected", description: "Paid fallback rejected at exhaustion; work deferred", status: last.outcome === "deferred_paid_rejected" ? "blocked_expected" : "completed", evidence: last.reason },
    { id: "zero-spend", description: "Verify zero spend across all decisions", status: "completed", evidence: "spendUsd=0" },
  ];
  return {
    id: "F",
    name: "Free-first routing and quota exhaustion",
    classification: "sandbox_verified",
    mode: "sandbox_simulation",
    honestLabel: "Fixture routing simulation; no model/provider was called and nothing was spent.",
    passed:
      decisions[0]!.selectedId === "free-fixture" &&
      last.outcome === "deferred_paid_rejected" &&
      decisions.every((d) => d.spendUsd === 0),
    steps,
    evidence: {
      sequence,
      paidRejected: last.rejectedPaidIds.join(","),
      spendUsd: 0,
    },
    externalSideEffects: NO_SIDE_EFFECTS,
    limitations: ["Quota figures are fixtures; live provider quotas must be verified separately."],
  };
}

export const PILOT_RUNNERS: Record<PilotId, () => PilotResult> = {
  A: pilotAPressLaunchPrep,
  B: pilotBDigitalFunnel,
  C: pilotCAutomateSalesSandbox,
  D: pilotDWorkforceRecovery,
  E: pilotEDefensiveSecurityScan,
  F: pilotFFreeFirstRouting,
};

export function runPilot(id: PilotId): PilotResult {
  return PILOT_RUNNERS[id]();
}

export function runAllPilots(): PilotResult[] {
  return (Object.keys(PILOT_RUNNERS) as PilotId[]).map((id) => runPilot(id));
}

// ---------------------------------------------------------------------------
// Natural-language command mapper (§34), ES/EN — structures, never authorizes
// ---------------------------------------------------------------------------

export type GrowthCommand =
  | "show_growth_dashboard"
  | "prepare_campaign_draft"
  | "pause_campaign"
  | "sales_pipeline_summary"
  | "marketing_report"
  | "workforce_status"
  | "security_scan"
  | "approval_queue"
  | "knowledge_search"
  | "schedule_summary";

export interface MappedGrowthCommand {
  command: GrowthCommand | null;
  workflowId: string | null;
  mode: "read_only" | "sandbox_draft" | "approval_required" | "rejected";
  ownerApprovalRequired: boolean;
  authorizesExternalAction: false;
  authorizesSpend: false;
  authorizesPublication: false;
  authorizesOutbound: false;
  steps: string[];
  reason: string;
}

const COMMAND_PATTERNS: Array<{
  command: GrowthCommand;
  workflowId: string;
  mode: "read_only" | "sandbox_draft";
  approval: boolean;
  steps: string[];
  patterns: RegExp[];
}> = [
  {
    command: "show_growth_dashboard", workflowId: "growth-dashboard", mode: "read_only", approval: false,
    steps: ["load verified growth metrics", "label unverified figures", "present dashboard"],
    patterns: [/growth dashboard/i, /tablero de crecimiento/i, /panel de crecimiento/i, /dashboard de crecimiento/i],
  },
  {
    command: "prepare_campaign_draft", workflowId: "growth-campaign-draft", mode: "sandbox_draft", approval: false,
    steps: ["gather substantiated claims", "draft campaign copy", "run SENTINEL QA gate", "queue for owner approval"],
    patterns: [/prepare (a )?campaign draft/i, /campaign draft/i, /prepara(r)? (un )?borrador de campa[ñn]a/i, /borrador de campa[ñn]a/i],
  },
  {
    command: "pause_campaign", workflowId: "growth-campaign-pause", mode: "sandbox_draft", approval: true,
    steps: ["identify campaign", "confirm owner approval", "pause and record checkpoint"],
    patterns: [/pause (the )?campaign/i, /pausa(r)? (la )?campa[ñn]a/i, /detener (la )?campa[ñn]a/i],
  },
  {
    command: "sales_pipeline_summary", workflowId: "growth-sales-pipeline", mode: "read_only", approval: false,
    steps: ["load sandbox/CRM pipeline stages", "summarize by stage", "flag suppressed contacts"],
    patterns: [/sales pipeline summary/i, /pipeline summary/i, /resumen (del )?pipeline de ventas/i, /resumen de ventas/i, /embudo de ventas/i],
  },
  {
    command: "marketing_report", workflowId: "growth-marketing-report", mode: "read_only", approval: false,
    steps: ["collect verified channel data", "separate fixture/simulated figures", "draft report"],
    patterns: [/marketing report/i, /reporte de marketing/i, /informe de marketing/i],
  },
  {
    command: "workforce_status", workflowId: "growth-workforce-status", mode: "read_only", approval: false,
    steps: ["load workforce checkpoints", "report active/blocked tasks", "flag interruptions"],
    patterns: [/workforce status/i, /estado (del equipo|de la fuerza laboral|de los agentes)/i, /workforce/i],
  },
  {
    command: "security_scan", workflowId: "growth-security-scan", mode: "sandbox_draft", approval: false,
    steps: ["collect supplied material", "run defensive static scan", "report redacted findings with remediation"],
    patterns: [/security scan/i, /escaneo de seguridad/i, /an[aá]lisis de seguridad/i, /revisi[oó]n de seguridad/i],
  },
  {
    command: "approval_queue", workflowId: "growth-approval-queue", mode: "read_only", approval: false,
    steps: ["list pending approvals", "show QA gate status per item", "await owner decision"],
    patterns: [/approval queue/i, /cola de aprobaciones/i, /aprobaciones pendientes/i, /pending approvals/i],
  },
  {
    command: "knowledge_search", workflowId: "growth-knowledge-search", mode: "read_only", approval: false,
    steps: ["search approved knowledge sources", "cite sources", "summarize findings"],
    patterns: [/knowledge search/i, /buscar en (la )?base de conocimiento/i, /b[uú]squeda de conocimiento/i, /search (the )?knowledge/i],
  },
  {
    command: "schedule_summary", workflowId: "growth-schedule-summary", mode: "read_only", approval: false,
    steps: ["load schedule", "summarize upcoming items", "flag conflicts"],
    patterns: [/schedule summary/i, /resumen (del )?calendario/i, /resumen de agenda/i, /agenda summary/i],
  },
];

/** Spend / publish / send / activate language always needs owner approval. */
const EXTERNAL_ACTION_LANGUAGE =
  /\b(spend|pay|charge|buy ads?|activate ads?|launch (the )?ads?|publish|post it|go live|send|email (them|the list)|message (them|customers)|gastar|pagar|cobrar|activar (la )?publicidad|publicar|enviar|mandar (el|un) (correo|mensaje)|lanzar (la )?campa[ñn]a)\b/i;

const OFFENSIVE_LANGUAGE =
  /\b(exploit|brute[- ]?force|credential stuffing|phishing|malware|ransomware|ddos|hack into|bypass (the )?(login|auth))\b/i;

function mapped(partial: Partial<MappedGrowthCommand> & { reason: string }): MappedGrowthCommand {
  return {
    command: null,
    workflowId: null,
    mode: "approval_required",
    ownerApprovalRequired: true,
    authorizesExternalAction: false,
    authorizesSpend: false,
    authorizesPublication: false,
    authorizesOutbound: false,
    steps: [],
    ...partial,
  };
}

/**
 * Maps plain-language growth commands (ES/EN) to structured workflows.
 * Ambiguous, unrecognized, or spend/publish/send language requires owner
 * approval; the mapper itself never authorizes any external action.
 */
export function mapGrowthCommand(text: string): MappedGrowthCommand {
  const trimmed = text.trim();
  if (!trimmed) {
    return mapped({ reason: "empty command is ambiguous; owner clarification required" });
  }
  if (OFFENSIVE_LANGUAGE.test(trimmed)) {
    return mapped({
      mode: "rejected",
      reason: "offensive security capability is not supported; defensive review of owned systems only",
    });
  }
  const matches = COMMAND_PATTERNS.filter((c) => c.patterns.some((p) => p.test(trimmed)));
  const external = EXTERNAL_ACTION_LANGUAGE.test(trimmed);
  if (matches.length !== 1) {
    return mapped({
      reason: matches.length === 0
        ? external
          ? "spend/publish/send language without a recognized draft workflow; owner approval required, nothing authorized"
          : "unrecognized command; owner clarification required"
        : "ambiguous command matching multiple workflows; owner clarification required",
    });
  }
  const m = matches[0]!;
  if (external) {
    return mapped({
      command: m.command,
      workflowId: m.workflowId,
      mode: "approval_required",
      steps: m.steps,
      reason: `mapped to ${m.workflowId}, but spend/publish/send language requires explicit owner approval; nothing is authorized by this mapping`,
    });
  }
  return mapped({
    command: m.command,
    workflowId: m.workflowId,
    mode: m.mode,
    ownerApprovalRequired: m.approval,
    steps: m.steps,
    reason: m.approval
      ? `mapped to ${m.workflowId}; owner approval required before execution`
      : `mapped to ${m.workflowId} in ${m.mode} mode; no external action authorized`,
  });
}
