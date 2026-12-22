import type { z } from "zod";

import type { Language } from "../i18n";
import * as S from "../schemas";

/**
 * SYNTHETIC DATA. Shown only when the build has no server address, always under a "Synthetic data" label.
 * It mirrors the honest starting state of an unconnected system: no verified revenue, providers not configured,
 * release gate not approved. Nothing here is a real customer, sale, score or result.
 */
const now = Date.now();
const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
const inHours = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

export const WS = "demo-ws-holding";
export const WS_PERSONAL = "demo-ws-personal";

export const missions: z.infer<typeof S.MissionList> = {
  missions: [{
    schemaVersion: 1, id: "demo-mission-1", workspaceId: WS, projectId: "demo-project-1",
    objective: "Synthetic demo mission (no server connected)", priority: "normal",
    autonomyLevel: 1, budgetCapCents: 0, status: "proposed",
    stopConditions: ["demo_mode"], createdAt: iso(60),
  }],
};
export const missionDetail: z.infer<typeof S.MissionDetail> = {
  mission: missions.missions[0]!,
  steps: [], traces: [], agents: [],
  cost: {
    modelCostCents: 0, inputTokens: 0, outputTokens: 0, modelCalls: 0,
    basis: "Synthetic data: no model call has been recorded for this demo mission.",
  },
  inspections: [],
};
export const emergencyState: z.infer<typeof S.EmergencyState> = {
  halted: false,
  controls: [
    { scopeType: "workspace", scopeId: WS, halted: false, reason: null, updatedBy: null, updatedAt: null },
    { scopeType: "global_autonomous_missions", scopeId: "global", halted: false, reason: null, updatedBy: null, updatedAt: null },
    { scopeType: "global_paid_execution", scopeId: "global", halted: false, reason: null, updatedBy: null, updatedAt: null },
    { scopeType: "global_external_comms", scopeId: "global", halted: false, reason: null, updatedBy: null, updatedAt: null },
  ],
};

export const workspaces: z.infer<typeof S.WorkspaceList> = {
  workspaces: [
    { workspace: { id: WS, slug: "trinity-holding", name: "Trinity Holding" }, role: "owner" },
    { workspace: { id: WS_PERSONAL, slug: "personal-hq", name: "Personal HQ" }, role: "owner" },
  ],
};

const financials = { collectedRevenueCents: 0, netProfitCents: 0, estimatedAiSpendCents: 184 };

export const briefing: Record<Language, z.infer<typeof S.BriefingResponse>> = {
  es: {
    briefing: {
      briefingType: "morning", language: "es", generatedAt: iso(42), narrativeSource: "synthetic_fixture",
      executiveSummary: "Dos decisiones te esperan. No hay ingresos verificados todavía y ningún proveedor de pago está configurado.",
      priorities: [
        { rank: 1, kind: "approvals", title: "Decidir la campaña de lanzamiento de ACTION LAB", rationale: "Caduca hoy; sin tu decisión no se genera ninguna pieza." },
        { rank: 2, kind: "integrity", title: "Conectar el procesador de pagos en modo prueba", rationale: "Sin él ninguna venta puede verificarse." },
        { rank: 3, kind: "revenue", title: "Revisar la oferta de TRINITY TO START", rationale: "Es el producto existente más cercano a poder venderse." },
      ],
      alerts: [{ severity: "warning", kind: "integrations", message: "0 de 6 proveedores tienen credenciales en este servidor." }],
      verifiedFinancials: financials,
      commercialPipeline: { activeOffers: 2, topOpportunityTitle: "Paquete de automatización para clínicas", qualifiedLeadsCount: 0 },
      governanceAndIntegrity: { pendingApprovals: 3, releaseGateApproved: false, externallyBlockedJourneys: 4 },
    },
  },
  en: {
    briefing: {
      briefingType: "morning", language: "en", generatedAt: iso(42), narrativeSource: "synthetic_fixture",
      executiveSummary: "Three decisions are waiting for you. There is no verified revenue yet and no paid provider is configured.",
      priorities: [
        { rank: 1, kind: "approvals", title: "Decide the ACTION LAB launch campaign", rationale: "It expires today; nothing is generated without your decision." },
        { rank: 2, kind: "integrity", title: "Connect the payment processor in test mode", rationale: "Without it no sale can be verified." },
        { rank: 3, kind: "revenue", title: "Review the TRINITY TO START offer", rationale: "It is the existing product closest to being sellable." },
      ],
      alerts: [{ severity: "warning", kind: "integrations", message: "0 of 6 providers have credentials on this server." }],
      verifiedFinancials: financials,
      commercialPipeline: { activeOffers: 2, topOpportunityTitle: "Automation package for clinics", qualifiedLeadsCount: 0 },
      governanceAndIntegrity: { pendingApprovals: 3, releaseGateApproved: false, externallyBlockedJourneys: 4 },
    },
  },
};

const approvalBase = { workspaceId: WS, decidedBy: null, decisionReason: null, decidedAt: null, consumedAt: null, businessId: null };
export const approvalsAll: z.infer<typeof S.Approval>[] = [
  {
    ...approvalBase, id: "apr-demo-001", requestedBy: "agent-apex-omni", actionType: "cinema.media_job", targetId: "campaign-action-lab-launch-v3",
    summary: "Generate three launch images for ACTION LAB", estimatedCostCents: 120, status: "pending",
    createdAt: iso(95), expiresAt: inHours(6), payloadHash: "sha256:9f2c41d07ab35e6618c0d4f1a7735b20",
  },
  {
    ...approvalBase, id: "apr-demo-002", requestedBy: "agent-growth", actionType: "ghl.campaign_schedule", targetId: "ghl-sequence-welcome-v1",
    summary: "Schedule the welcome email sequence to 0 opted-in contacts", estimatedCostCents: 0, status: "pending",
    createdAt: iso(260), expiresAt: inHours(30), payloadHash: "sha256:17be09aa4c5d2e8830f6b1c9d4e2a771",
  },
  {
    ...approvalBase, id: "apr-demo-005", requestedBy: "agent-press", actionType: "revenue.budget.raise", targetId: "biz-press",
    summary: "Raise Trinity Press's daily spend cap to $5.00 (synthetic example)", estimatedCostCents: 500, status: "pending", businessId: "biz-press",
    createdAt: iso(40), expiresAt: inHours(20), payloadHash: "sha256:5d0e7a1b93c2484fb6e19a3077c5d2e8",
  },
  {
    ...approvalBase, id: "apr-demo-003", requestedBy: "agent-press", actionType: "kdp.package_build", targetId: "kdp-workbook-habits-v2",
    summary: "Build the print package for the habits workbook", estimatedCostCents: 45, status: "rejected",
    createdAt: iso(60 * 50), decidedAt: iso(60 * 48), decidedBy: "demo-owner", decisionReason: "Cover artwork rights not confirmed.",
    expiresAt: iso(60 * 26), payloadHash: "sha256:c41a7e9920d1f3b65a8e0c2d7f119e04",
  },
  {
    ...approvalBase, id: "apr-demo-004", requestedBy: "agent-apex-omni", actionType: "model.paid_route", targetId: "route-claude-planning",
    summary: "Use a paid model for weekly planning", estimatedCostCents: 60, status: "expired",
    createdAt: iso(60 * 80), expiresAt: iso(60 * 56), payloadHash: "sha256:5d0e2b7741c9a6f38812e4b0aa93c6d5",
  },
];

export const integrations: z.infer<typeof S.IntegrationsHealth> = {
  integrations: [
    { id: "supabase", configured: false, healthState: "not_configured", detail: "Synthetic: no database credentials in demo mode." },
    { id: "omniroute", configured: false, healthState: "not_configured", detail: "Free-first model router not commissioned." },
    { id: "gohighlevel", configured: false, healthState: "not_configured", detail: "CRM sub-account not connected." },
    { id: "stripe", configured: false, healthState: "not_configured", detail: "Processor test keys not present." },
    { id: "youtube", configured: false, healthState: "not_configured", detail: "Channel OAuth not granted." },
    { id: "elevenlabs", configured: false, healthState: "not_configured", detail: "Voice provider not authorised." },
  ],
  summary: { configuredCount: 0, totalCount: 6, prepaidOnly: true, maxDailyBudgetCents: 500 },
};

export const auditLogs: z.infer<typeof S.AuditLogs> = {
  logs: [
    { id: "aud-1", actorId: "agent-apex-omni", action: "approval.requested", resourceType: "approval", resourceId: "apr-demo-001", outcome: "recorded", createdAt: iso(95) },
    { id: "aud-2", actorId: "agent-growth", action: "approval.requested", resourceType: "approval", resourceId: "apr-demo-002", outcome: "recorded", createdAt: iso(260) },
    { id: "aud-3", actorId: "demo-owner", action: "auth.login", resourceType: "session", resourceId: "session", outcome: "success", createdAt: iso(300) },
    { id: "aud-4", actorId: "demo-owner", action: "approval.rejected", resourceType: "approval", resourceId: "apr-demo-003", outcome: "success", createdAt: iso(60 * 48) },
    { id: "aud-5", actorId: "demo-owner", action: "emergency_control.halted", resourceType: "emergency_control", resourceId: WS, outcome: "success", createdAt: iso(60 * 120) },
    { id: "aud-6", actorId: "demo-owner", action: "emergency_control.resumed", resourceType: "emergency_control", resourceId: WS, outcome: "success", createdAt: iso(60 * 119) },
  ],
};

export const heartbeats: z.infer<typeof S.Heartbeats> = { heartbeats: [] };
export const hermesSessions: z.infer<typeof S.HermesSessions> = {
  sessions: [{
    id: "hermes-demo-1", workspaceId: WS, projectId: null, missionId: null, ownerUserId: "demo-owner",
    agentRole: "APEX", hermesSessionRef: "hermes:demo:1", modelConfig: { synthetic: true },
    status: "paused", createdAt: iso(180), updatedAt: iso(60),
  }],
};
export const eventSnapshot = [
  "id: approval.requested:1", "event: approval.requested",
  `data: ${JSON.stringify({ eventId: "approval.requested:1", eventType: "approval.requested", occurredAt: iso(95), payload: { actionType: "cinema.media_job" } })}`,
  "", "id: approval.requested:2", "event: approval.requested",
  `data: ${JSON.stringify({ eventId: "approval.requested:2", eventType: "approval.requested", occurredAt: iso(260), payload: { actionType: "ghl.campaign_schedule" } })}`,
  "", "event: heartbeat", 'data: {"streamedCount":2}', "",
].join("\n");

export const agents: z.infer<typeof S.AgentList> = {
  totalRegistered: 6,
  agents: [
    { agentId: "agent-apex-omni", name: "APEX", mission: "Executive strategy and owner briefings", toolAllowlist: ["briefing.read", "approval.request"], maxAutonomyLevel: 2, maxCostCentsPerRun: 0 },
    { agentId: "agent-trinity", name: "TRINITY", mission: "Personal assistance", toolAllowlist: ["memory.read"], maxAutonomyLevel: 1, maxCostCentsPerRun: 0 },
    { agentId: "agent-hermes", name: "HERMES", mission: "Reasoning, skills and agent sessions", toolAllowlist: ["skill.run"], maxAutonomyLevel: 2, maxCostCentsPerRun: 0 },
    { agentId: "agent-nexus", name: "NEXUS", mission: "Execution, leases, workers and recovery", toolAllowlist: ["mission.dispatch"], maxAutonomyLevel: 2, maxCostCentsPerRun: 0 },
    { agentId: "agent-sentinel", name: "SENTINEL", mission: "Independent evidence and quality checks", toolAllowlist: ["evidence.write"], maxAutonomyLevel: 1, maxCostCentsPerRun: 0 },
    { agentId: "agent-finance", name: "FINANCE", mission: "Budget, settlement and profit", toolAllowlist: ["ledger.read"], maxAutonomyLevel: 1, maxCostCentsPerRun: 0 },
  ],
};
const demoTools = ["briefing.read", "approval.request", "memory.read", "skill.run", "mission.dispatch", "evidence.write", "ledger.read"];
export const agentReadiness: z.infer<typeof S.AgentReadiness> = {
  readiness: {
    status: "blocked_not_configured", registeredTools: demoTools,
    modelGateway: {
      configuredProviders: [], verifiedModelCount: 0, freeModelCount: 0, status: "blocked_not_configured",
      catalogVerification: [], models: [],
    },
    agents: agents.agents.map((a) => ({ agentId: a.agentId, allowedTools: a.toolAllowlist ?? [], blockedTools: a.agentId === "agent-nexus" ? ["provider.paid_call"] : [] })),
  },
  tools: demoTools.map((toolId) => ({
    toolId, description: "Synthetic example tool.", estimatedMaxCostCents: 0,
    requiresApproval: toolId === "approval.request", riskLevel: "read_only",
  })),
  hermesTransports: (["email", "sms", "push", "webhook"] as const).map((channel) => ({
    channel, configured: false, verified: false, verification: "unconfigured" as const,
  })),
};
export const teams: z.infer<typeof S.Teams> = {
  teams: {
    research: ["market_researcher", "opportunity_hunter"],
    commercial: ["sales_strategist", "funnel_specialist"],
    creative: ["creative_director", "scriptwriter", "editor"],
    engineering: ["software_architect", "qa_engineer"],
    art: ["art_director"],
    product: ["product_strategist", "launch_strategist"],
  },
};

export const modelReadiness: z.infer<typeof S.ModelReadiness> = {
  readiness: { configuredProviders: [], verifiedModelCount: 0, freeModelCount: 0, status: "blocked_not_configured", models: [] },
};
export const routingDashboard: z.infer<typeof S.RoutingDashboard> = {
  dashboard: { totalDecisions: 0, cacheHits: 0, freeModelCalls: 0, paidModelCalls: 0, totalEstimatedCostCents: 0, cacheHitRate: 0 },
};
export const providersHealth: z.infer<typeof S.ProvidersHealth> = {
  providers: {
    omniroute: { configured: false, healthy: false, reason: "Synthetic: not configured in demo mode" },
    neokens: { configured: false, healthy: false, reason: "Synthetic: not configured in demo mode" },
  },
};

export const integrity: z.infer<typeof S.IntegrityDashboard> = {
  dashboard: {
    releaseGate: {
      approvedForProduction: false, evaluatedAt: iso(42),
      blockingReasons: ["Physical device acceptance not run", "Live provider verification not run"],
      checks: [
        { gateId: "g-tests", name: "Automated tests", passed: true, detail: "Synthetic: last run green." },
        { gateId: "g-device", name: "Physical device acceptance", passed: false, detail: "Not run on a Samsung phone." },
        { gateId: "g-live", name: "Live provider verification", passed: false, detail: "No provider is commissioned." },
      ],
    },
    journeySummary: { total: 18, sandboxVerified: 9, liveVerified: 0, physicalDeviceVerified: 0, externallyBlocked: 4, failed: 0, unverified: 5 },
    recentEvidenceCount: 0, openRepairIncidents: 0,
    latestProbes: [{ component: "api", healthState: "healthy", latencyMs: 41, checkedAt: iso(3) }],
  },
};
export const platformCapabilities: z.infer<typeof S.PlatformCapabilities> = {
  capabilities: [
    { capabilityId: "owner_auth", domain: "security", lifecycle: "sandbox_verified", evidenceBasis: "automated_test", blocker: null },
    { capabilityId: "approvals", domain: "governance", lifecycle: "sandbox_verified", evidenceBasis: "automated_test", blocker: null },
    { capabilityId: "creative_studio", domain: "creative", lifecycle: "blocked", evidenceBasis: "none", blocker: "No media provider commissioned" },
    { capabilityId: "payments", domain: "commerce", lifecycle: "blocked", evidenceBasis: "none", blocker: "Processor not connected" },
    { capabilityId: "push_notifications", domain: "devices", lifecycle: "unverified", evidenceBasis: "none", blocker: "Needs a physical phone" },
  ],
};
export const securityPosture: z.infer<typeof S.SecurityPosture> = {
  posture: {
    releaseBlockedByCriticalFindings: false, blockedOrQuarantinedEvents: 0, auditedAt: iso(42),
    constitutionalGuards: { prepaidOnlyDailyCeilingCents: 500 },
    findings: [{ severity: "info", category: "configuration", summary: "No provider credentials are present, so paid and external actions stay blocked." }],
  },
};

const emptyPnl: z.infer<typeof S.ProfitLoss> = {
  grossSalesCents: 0, collectedRevenueCents: 0, settledCashCents: 0, refundsCents: 0, chargebacksCents: 0,
  paymentFeesCents: 0, providerCostsCents: 0, operatingExpensesCents: 0, netProfitCents: 0,
};
export const pnl: z.infer<typeof S.PnlResponse> = { summary: emptyPnl };
export const weeklyReview: z.infer<typeof S.WeeklyReview> = {
  review: {
    operatingStage: "pre_revenue", verifiedNetProfitCents: 0, verifiedRevenueCents: 0, nextMilestone: "First verified sale of an existing product",
    activeVenturesCount: 3, capturedIdeasCount: 2, generatedAt: iso(42),
    recommendedPriorityActions: ["Connect the payment processor in test mode", "Finish the TRINITY TO START offer page", "Decide the ACTION LAB launch campaign"],
  },
};

export const memory: z.infer<typeof S.MemoryList> = {
  records: [
    { id: "mem-1", category: "preference", epistemicType: "stated", provenance: "owner_statement", confidence: 1, sensitivity: "low", content: "Briefings short, before 8:00.", createdAt: iso(60 * 72) },
    { id: "mem-2", category: "rule", epistemicType: "stated", provenance: "owner_statement", confidence: 1, sensitivity: "low", content: "Never spend on ads without an explicit approval.", createdAt: iso(60 * 200) },
    { id: "mem-3", category: "project", epistemicType: "inferred", provenance: "conversation", confidence: 0.6, sensitivity: "low", content: "PETWISE is a separate product and must not be merged with other catalogues.", createdAt: iso(60 * 300) },
  ],
};
export const memoryConflicts: z.infer<typeof S.MemoryConflicts> = { conflicts: [] };
export const memoryExplain = (query: string): z.infer<typeof S.MemoryExplain> => ({
  explanation: {
    query, explanationSummary: "Synthetic answer: in demo mode TRI matches only the three example memories.",
    matchedRecords: memory.records.slice(0, 1).map((r) => ({
      id: r.id, content: r.content, category: r.category, epistemicType: r.epistemicType,
      provenance: r.provenance, confidence: r.confidence, verifiedAt: r.createdAt, relevanceScore: 0,
    })),
    activeConflicts: [],
  },
});
export const goals: z.infer<typeof S.Goals> = {
  goals: [{
    id: "goal-1", workspaceId: WS, businessObjective: "First verified sale of an existing product (synthetic example)",
    targetOutcome: "One verified paid order", currentBaseline: "No verified sale yet", successMetric: "verified paid orders",
    priority: "high", autonomyLevel: "L1_PREPARE", dependencies: [], status: "active", progressPct: 0,
    supportingEvidence: [], nextAction: "Synthetic example: finish the existing offer page.",
    createdAt: iso(60 * 24), updatedAt: iso(120),
  }],
};
const demoIdea = (id: string, title: string, description: string, businessArea: string): z.infer<typeof S.Ideas>["ideas"][number] => ({
  id, workspaceId: WS, title, normalizedTitle: title.toLowerCase(), description, businessArea,
  sourceChannel: "tri_text", priority: "normal", triageStatus: "captured",
  attachedProjectId: null, duplicateOfId: null, createdBy: "demo-owner", createdAt: iso(300), updatedAt: iso(300),
});
export const ideas: z.infer<typeof S.Ideas> = {
  ideas: [
    demoIdea("idea-1", "Workbook series for habit tracking", "Synthetic example: colour workbooks for KDP, original artwork only.", "press"),
    demoIdea("idea-2", "Clinic follow-up automation", "Synthetic example: appointment reminders through the existing CRM.", "automate"),
  ],
};
export const ideaCreated: z.infer<typeof S.IdeaCreated> = { idea: ideas.ideas[0]!, duplicateDetected: false };
export const decisions: z.infer<typeof S.Decisions> = {
  decisions: [{
    id: "dec-1", kind: "authorized", title: "Launch existing offers before new businesses (synthetic example)",
    jobType: null, score: null, reason: "Synthetic example: decided by the owner; revisit after the first verified sale.",
    jobId: null, assigneeAgentId: null, dueAt: null, createdAt: iso(60 * 48),
  }],
  followUpsDue: [],
};

export const inbox: z.infer<typeof S.Inbox> = { conversations: [] };
export const search: z.infer<typeof S.SearchResults> = {
  results: { workspaceId: WS, query: "synthetic", customers: [], prospects: [], funnels: [], goals: [], totalMatches: 0 },
};

export const revenueOverview: z.infer<typeof S.RevenueOverview> = {
  verifiedRevenueCents: 0, verifiedProfitLoss: emptyPnl,
  businesses: [
    { id: "biz-digital", name: "Trinity Digital", typeId: "business_templates", status: "active", automationMode: "supervised" },
    { id: "biz-press", name: "Trinity Press", typeId: "kdp_publishing", status: "active", automationMode: "supervised" },
    { id: "biz-automate", name: "Trinity Automate", typeId: "ai_automation_packages", status: "active", automationMode: "supervised" },
  ],
  outstandingRoyalties: [],
  marketplaces: [
    { definition: { id: "kdp", displayName: "Amazon KDP", setupInstructions: "Manual upload; no publishing API." }, connection: null },
    { definition: { id: "gumroad", displayName: "Gumroad" }, connection: null },
  ],
  pendingApprovals: approvalsAll.filter((a) => a.status === "pending").map((a) => ({ id: a.id, actionType: a.actionType, summary: a.summary, status: a.status })),
  honesty: "Synthetic data. No sale has been verified.",
};
const demoBusiness = (id: string, name: string, typeId: string, brandId: string, priority: string): z.infer<typeof S.BusinessEntity> => ({
  id, workspaceId: WS, typeId, priority, brandId, name, slug: id.replace("biz-", "trinity-"), status: "active", automationMode: "supervised",
  budget: { dailySpendCapMinor: 0, monthlySpendCapMinor: 0, currency: "USD", prepaidOnly: true },
  notes: "Synthetic example. No spend is authorised.", createdAt: "2026-12-01T15:00:00.000Z", updatedAt: "2026-12-20T15:00:00.000Z", statusReason: null,
});
export const businessEntities = [
  demoBusiness("biz-digital", "Trinity Digital", "business_templates", "TRINITY_DIGITAL", "P0"),
  demoBusiness("biz-press", "Trinity Press", "kdp_publishing", "TRINITY_PRESS", "P1"),
  demoBusiness("biz-automate", "Trinity Automate", "ai_automation_packages", "TRINITY_AUTOMATE", "P2"),
];
export const business = (businessId: string): z.infer<typeof S.BusinessDetail> => ({ business: businessEntities.find((b) => b.id === businessId) ?? businessEntities[0]! });
export const financeReport = (basis: "actual" | "forecast"): z.infer<typeof S.FinanceReport> => ({
  report: { basis, fromMonth: "2020-01", toMonth: "2030-12", totals: [], byBusiness: [], byBrand: [], byProduct: [], byMarketplace: [], byMonth: [] },
});
export const venturesStatus: z.infer<typeof S.VenturesStatus> = {
  capability: "TRINITY VENTURES", outboundEnabled: false, externalPublicationEnabled: false, dailySpendBudgetUsd: 0, verifiedRevenueUsd: 0,
  authoritativeCrm: "ghl", productionStatus: "NO-GO",
  registryCounts: {
    discovery: {
      version: "synthetic", upstreams: 0, mitUpstreams: 0, awaitingLicenseReview: 0, acaSkills: 0,
      dissectionSections: 0, criteria: 0, totalWeight: 0, gates: 0, lifecycleStates: 0,
      humanApprovalStates: 0, collectionMaxPages: 0, ipMinConsecutiveWords: 0,
    },
    seo: {
      cmsAdapters: 0, cmsDisabledExperimental: 0, cmsExportFallbacks: 0, cmsLivePublishingEnabled: 0,
      readinessChecks: 0, searchDataProviders: 0, searchIntents: 0, publishingStates: 0,
      altoRankAdapterEnabled: 0, aiVisibilityActivated: 0,
    },
    acquisition: {
      acaSkills: 0,
      acaTracks: { strategy: 0, audience: 0, outreach: 0, deliverability: 0, content: 0, operations: 0 },
      acaSiteCommandsListed: 0, acaAbsentCommands: 0, providers: 0, authoritativeCrm: "ghl",
      funnelStages: 0, replyClasses: 0, outboundEnabled: false, acaAdapterStatus: "disabled",
      sellbirdLicenseReview: "awaiting_license_review", sellbirdOutboundEnabled: false,
      regimeExample: "STRICTEST_DEFAULT",
    },
    financeOps: {
      services: 0, brands: 0, categories: 0, upstreamPoweredServices: 0, attributionChannels: 0,
      nonActualLedgerKinds: 0, roleDescriptors: 0, sentinelChecklistItems: 0, sentinelMandatoryItems: 0,
      scheduledIntelligence: 0, envVars: 0, emergencyScopes: 0,
    },
    licenseDecisions: { upstreams: 0, awaitingReview: 0, signedDecisions: 0, permissiveRecorded: 0 },
    commissioning: { providers: 0, outboundEnabledProviders: 0, defaultSpendCapUsd: 0 },
  },
  honesty: "Synthetic data. Nothing is published, sent or spent.",
};
export const venturesPilots: z.infer<typeof S.VenturesPilots> = {
  pilots: [
    {
      id: "A", name: "Opportunity discovery (synthetic example)", classification: "sandbox_verified", passed: true,
      steps: [
        { id: "A1", description: "Dissect a business model from a fixture", status: "completed", evidence: "fixture" },
        { id: "A2", description: "Publish the result", status: "blocked_expected", evidence: "publication disabled" },
      ],
      evidence: { fixtures: 1 }, externalSideEffects: { publication: false, outbound: false, spendUsd: 0, networkCalls: 0, externalWrites: 0 },
      limitations: ["Runs on fixtures only."],
    },
  ],
  honesty: "Synthetic data. Sandbox pilots only.",
};
export const offers: z.infer<typeof S.Offers> = {
  offers: [
    { id: "offer-1", workspaceId: WS, offerCode: "SAMPLE-START", name: "TRINITY TO START", category: "digital_product", activePriceCents: 0, estimatedMarginBps: 0, turnaroundDays: 0, deliverables: ["Synthetic example: the course itself", "Synthetic example: a workbook"], active: false },
    { id: "offer-2", workspaceId: WS, offerCode: "SAMPLE-LAB", name: "ACTION LAB", category: "high_ticket_service", activePriceCents: 0, estimatedMarginBps: 0, turnaroundDays: 7, deliverables: ["Synthetic example: a working session", "Synthetic example: a written plan"], active: false },
  ],
};
export const opportunities: z.infer<typeof S.Opportunities> = {
  opportunities: [{
    id: "opp-1", workspaceId: WS, title: "Automation package for clinics (synthetic example)", category: "custom_automation",
    estimatedRevenueCents: 0, expectedMarginBps: 0, startupCostCents: 0, timeToFirstSaleDays: 0, riskScore: 0,
    complianceVerified: false, expectedValueScore: 0,
    evidenceSummary: "Synthetic example: candidate only, no dated evidence attached yet.", status: "evaluated",
  }],
};
export const kdpProjects: z.infer<typeof S.KdpProjects> = {
  projects: [{
    id: "kdp-1", workspaceId: WS, businessId: "biz-press", category: "workbook",
    workingTitle: "Habits workbook (synthetic example)", subtitle: "", authorName: "Demo Author", language: "es",
    specs: { trimWidthIn: 8.5, trimHeightIn: 11, ink: "black_white", paper: "white", illustrationCount: 0, singleSided: false, bleed: false, pageCount: 120 },
    stage: "brief",
    stageHistory: [{ stage: "brief", enteredAt: iso(60 * 24), completedAt: null, evidenceRef: null, actor: "demo-owner" }],
    aiDeclaration: null, rightsScreen: null, preflight: null, royaltyQuote: null,
    listPriceMinor: null, currency: "USD", keywords: [], bisacCategories: [],
    description: "Synthetic example. No print package has been built.", asin: null, publishedAt: null,
    isSample: true, createdAt: iso(60 * 24), updatedAt: iso(120),
  }],
  stages: [
    "opportunity", "research", "brief", "rights", "outline", "assets", "editorial", "layout",
    "preflight", "financial", "approval", "package", "confirmation", "monitoring",
  ],
};
// One package whose files failed the byte check, so the screen shows a blocked package rather than a clean one.
export const kdpPackages: z.infer<typeof S.KdpPackages> = {
  packages: [{
    projectId: "kdp-1", generatedAt: "2026-12-20T15:00:00.000Z", mode: "manual_required",
    note: "Synthetic example. Nothing was built, uploaded or published.",
    metadata: {
      title: "Habits workbook", subtitle: "A twelve-week planner", authorName: "Demo Author", language: "es",
      description: "Synthetic description.", keywords: ["habits", "planner"], bisacCategories: ["SEL016000"], listPriceMinor: 0, currency: "USD",
    },
    specs: { trimWidthIn: 8.5, trimHeightIn: 11, ink: "black_white", paper: "white", illustrationCount: 0, singleSided: false, bleed: false, pageCount: 120 },
    preflight: {
      pageCount: 120, trimWidthIn: 8.5, trimHeightIn: 11, bleedIn: 0, interiorPageWidthIn: 8.5, interiorPageHeightIn: 11,
      gutterMarginIn: 0.5, outsideMarginMinIn: 0.25, topBottomMarginMinIn: 0.25, spineWidthIn: 0.27, spineTextAllowed: true,
      coverWidthIn: 17.52, coverHeightIn: 11.25, warnings: ["Synthetic warning: cover file not supplied."], errors: ["Synthetic error: interior file missing."], passed: false,
    },
    royaltyQuote: {
      scheduleVersion: "demo", marketplace: "US", currency: "USD", format: "paperback", listPriceMinor: 0, royaltyRateBps: 0,
      grossRoyaltyMinor: 0, printingCostMinor: 0, royaltyPerUnitMinor: 0, trimClass: null, warnings: ["Synthetic: no price set, so no royalty can be quoted."],
    },
    aiDisclosure: { disclosureRequired: false, declaration: {}, statement: "Synthetic statement.", checklistAnswers: [] },
    files: [],
    preflightRulesVersion: "demo", manifestSha256: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    checklist: [
      { step: "Upload interior", detail: "Done by hand in KDP. TRI never uploads.", done: false },
      { step: "Upload cover", detail: "Done by hand in KDP.", done: false },
    ],
  }],
};
const demoProduct = (
  id: string, businessId: string, name: string, status: "draft" | "publish_ready",
  variants: z.infer<typeof S.Products>["products"][number]["variants"],
  files: z.infer<typeof S.Products>["products"][number]["files"],
): z.infer<typeof S.Products>["products"][number] => ({
  id, workspaceId: WS, businessId, name, description: "Synthetic example of a digital product.", status,
  basePriceMinor: 0, currency: "USD", licenseTiers: [], variants, files, versions: [], ipAssetIds: [],
  claims: {}, verifiedActuals: {}, isSample: true, createdAt: iso(30), updatedAt: iso(2),
});
const demoFile = (id: string, filename: string, role: "preview" | "deliverable"): z.infer<typeof S.Products>["products"][number]["files"][number] => ({
  id, filename, format: "pdf", sha256: "0".repeat(64), byteSize: 0, role,
  isPreview: role === "preview", watermarked: role === "preview",
});
export const products: z.infer<typeof S.Products> = {
  products: [
    demoProduct("prod-1", "biz-press", "TRINITY TO START", "draft",
      [{ id: "var-1", name: "Standard", priceMinor: 0, currency: "USD", fileIds: ["file-2"], licenseTierId: "personal" }],
      [demoFile("file-1", "sample-preview.pdf", "preview"), demoFile("file-2", "sample.pdf", "deliverable")]),
    demoProduct("prod-2", "biz-press", "ACTION LAB", "publish_ready", [], [demoFile("file-3", "sample.pdf", "deliverable")]),
    demoProduct("prod-3", "biz-digital", "PETWISE", "draft", [], []),
  ],
  bundles: [],
};
export const learningRecords: z.infer<typeof S.LearningRecords> = {
  records: [
    { id: "trusted-outcome:sample-1", sourceDomain: "content", outcome: "mixed", status: "recorded", observation: "Synthetic example: a draft was sent back once before it was accepted.", lessonLearned: "Synthetic example: shorter openings are accepted more often.", proposedAction: "Synthetic example: review the evidence and try a shorter opening.", evidenceRef: "synthetic", createdAt: iso(1) },
  ],
};

export const quantStatus: z.infer<typeof S.QuantStatus> = {
  mode: "paper", liveEnabled: false, broker: { paper: "simulated", live: "disabled", liveBroker: "none" }, halts: [],
  orderRoutingConfigured: false, note: "Paper trading only. Simulated results are never counted as revenue.",
};
export const quantStrategies: z.infer<typeof S.QuantStrategies> = { strategies: [] };
export const quantBots: z.infer<typeof S.QuantBots> = { bots: [] };
export const quantOrders: z.infer<typeof S.QuantOrders> = { orders: [], mode: "paper" };
export const quantExperiments: z.infer<typeof S.QuantExperiments> = { experiments: [], champion: null };

export const growthStatus: z.infer<typeof S.GrowthStatus> = {
  automationMode: "manual", outboundEnabled: false, externalPublicationEnabled: false, dailySpendBudgetUsd: 0, verifiedRevenueUsd: 0,
  honesty: "Synthetic data. Outbound messaging and publication are switched off.", registryCounts: { total: 0 },
};
export const growthPilots: z.infer<typeof S.GrowthPilots> = { pilots: [] };
export const acquisitionDashboard: z.infer<typeof S.AcquisitionDashboard> = {
  dashboard: {
    totalProspects: 0, tierAProspects: 0, suppressedProspects: 0, certifiedPreviews: 0, totalReferrals: 0,
    unitEconomics: { verifiedCollectedRevenueCents: 0, verifiedNetProfitCents: 0, cacCents: null, cacStatus: "unknown_no_spend", activeSubscriptionsCount: 0, activeMrrCents: 0 },
  },
};
export const prospects: z.infer<typeof S.Prospects> = {
  prospects: [
    { id: "prospect-sample-1", businessName: "Casa Lumen (synthetic example)", canonicalDomain: "casalumen.example", country: "CO", marketCategory: "beauty", contactChannel: "email_b2b", sourceProvenance: "Synthetic example", qualificationScore: 82, qualificationTier: "A", suppressed: false, stage: "researched", updatedAt: iso(180) },
    { id: "prospect-sample-2", businessName: "North Pier Fitness (synthetic example)", canonicalDomain: "northpier.example", country: "US", marketCategory: "fitness", contactChannel: null, sourceProvenance: "Synthetic example", qualificationScore: 41, qualificationTier: "C", suppressed: true, stage: "researched", updatedAt: iso(900) },
  ],
};
export const ghlCapabilities: z.infer<typeof S.GhlCapabilities> = {
  capabilities: [
    { capability: "contacts.upsert", support: "supported_api", sourceOfTruth: "ghl", notes: "Synthetic. No sub-account is connected in demo mode." },
    { capability: "pipelines.list", support: "read_only", sourceOfTruth: "ghl", notes: "Synthetic." },
    { capability: "social_planner.schedule_post", support: "supported_api", sourceOfTruth: "ghl", notes: "Synthetic. Always needs owner approval." },
    { capability: "conversations.send_message", support: "manual_configuration_required", sourceOfTruth: "ghl", notes: "Synthetic. Not something TRI can do." },
    { capability: "payments.verified_settlement", support: "webhook_event", sourceOfTruth: "payment_processor", notes: "Synthetic. The payment processor holds the true record." },
  ],
};
export const creativeTaste: z.infer<typeof S.CreativeTaste> = {
  profile: { workspaceId: WS, brandProfile: "all", approvedCount: 0, rejectedCount: 0, avgApprovedScore: null, avgRejectedScore: null, hillClimbingReady: false },
};
export const youtubePlans: z.infer<typeof S.YoutubePlans> = {
  plans: [{
    id: "yt-1", workspaceId: WS, channelHandle: "@demo-channel", format: "educational_faceless",
    topic: "How a small studio plans a product launch (synthetic example)", stage: "topic_qualification",
    rightsValidated: false, licenseType: "original_trinity", rankingItems: [],
    revenueStatus: "forecast_only_unverified", verifiedAdRevenueCents: 0, createdAt: iso(60 * 24),
  }],
};

export const skillDashboard: z.infer<typeof S.SkillDashboard> = {
  dashboard: { totalSkillPackages: 4, activeSkills: 0, certifiedSkills: 0, pausedSkills: 0, importedProcedures: 0, discoveredOpportunities: 2, estimatedMonthlyMinutesSaved: 0, evaluationRuns: 0, availableTemplates: 3 },
};
export const skillTemplates: z.infer<typeof S.SkillTemplates> = {
  templates: [
    { templateId: "tpl-brief", name: "Morning briefing", department: "executive", pattern: "scheduled_report", requiresOwnerActivation: true },
    { templateId: "tpl-followup", name: "Lead follow-up draft", department: "growth", pattern: "draft_for_approval", requiresOwnerActivation: true },
    { templateId: "tpl-preflight", name: "KDP preflight check", department: "press", pattern: "file_check", requiresOwnerActivation: true },
  ],
};
export const workflowCatalog: z.infer<typeof S.WorkflowCatalog> = {
  totalWorkflows: 2, runtimePlatform: "nexus",
  workflows: [
    { workflowId: "wf-briefing", family: "executive", owningEngine: "apex", executionBackend: "nexus", requiresOwnerApproval: false },
    { workflowId: "wf-campaign", family: "growth", owningEngine: "hermes", executionBackend: "nexus", requiresOwnerApproval: true },
  ],
};
export const scheduleCatalog: z.infer<typeof S.ScheduleCatalog> = {
  timezone: "America/Bogota", totalSchedules: 1,
  schedules: [{ scheduleKey: "morning-briefing", name: "Morning briefing", cronExpression: "0 7 * * *", ownerAuthority: "owner_activated", costClass: "free" }],
};
export const pushTokens: z.infer<typeof S.PushTokens> = { pushTokens: [] };
export const healthLive: z.infer<typeof S.HealthLive> = { status: "ok", service: "demo (no server)", version: "synthetic" };
export const healthReady: z.infer<typeof S.HealthReady> = { status: "demo", checks: { database: { status: "not_connected", engine: "none" } } };

// ---- Department readings: synthetic, in the formats pinned from the TRIAPP handlers. Money is zero throughout. ----
const SYN = "Synthetic data. Nothing is published, sent or spent.";
export const apifyActors: z.infer<typeof S.ApifyActors> = {
  actors: [{ actorId: "sample~public-search", purpose: "Synthetic example: public business discovery", permittedSources: ["public_search_index"], maxItemsAllowed: 50, maxCostCentsPerRun: 50, retentionDays: 90 }],
};
export const markets: z.infer<typeof S.Markets> = {
  markets: [
    { countryCode: "CO", marketName: "Colombia", language: "es", currency: "USD", timezone: "America/Bogota", permittedContactChannels: ["email_b2b", "inbound_form", "referral"], regulatoryFramework: "Ley 1581 de 2012 (Habeas Data)", priorityCategories: ["beauty", "restaurants"], commercialRestrictions: ["explicit_opt_in_for_whatsapp", "no_unsolicited_mass_blast"] },
    { countryCode: "US", marketName: "United States", language: "en", currency: "USD", timezone: "America/New_York", permittedContactChannels: ["email_b2b", "inbound_form"], regulatoryFramework: "CAN-SPAM & CCPA", priorityCategories: ["ecommerce", "fitness"], commercialRestrictions: ["no_unsolicited_mass_blast"] },
  ],
};
export const unitEconomics: z.infer<typeof S.UnitEconomics> = {
  unitEconomics: { verifiedCollectedRevenueCents: 0, verifiedNetProfitCents: 0, totalAcquisitionCostCents: 0, payingCustomersCount: 0, cacCents: null, cacStatus: "undefined_zero_paying_customers", activeSubscriptionsCount: 0, activeMrrCents: 0 },
};
export const pilotReport: z.infer<typeof S.PilotReport> = {
  report: {
    pilotName: "Synthetic 7-day first-sale pilot", baselineCurrency: "USD", prospectsResearched: 0, qualifiedTierA: 0, suppressedContacts: 0, certifiedPreviews: 0,
    verifiedPaidSales: 0, verifiedRevenueCents: 0, totalAcquisitionExpenseCents: 0, verifiedNetProfitCents: 0, cacCents: null,
    cacStatus: "undefined_zero_paying_customers", pilotSucceeded: false, honestStatus: "IN_PROGRESS_ZERO_VERIFIED_SALES", reportedAtUtc: iso(5),
  },
};
export const portfolio: z.infer<typeof S.Portfolio> = { items: [] };
export const growthUpstreams: z.infer<typeof S.GrowthUpstreams> = {
  upstreams: [{ id: "sample-upstream", repo: "example/sample", url: "https://example.invalid/sample", pinnedSha: "0000000000000000000000000000000000000000", license: "MIT", licenseNote: "Synthetic example", reviewedAt: "2026-12-22", verdict: "concepts_only", integrationMode: "registry_only_never_executed" }],
  registryCounts: { total: 0, sapperConcepts: 0, sellbirdSurfaces: 0, marketingSkills: 0, byOwner: {}, byCatalogueCategory: {} },
  honesty: SYN,
};
export const forecastVsActual: z.infer<typeof S.ForecastVsActual> = { lines: [] };
export const wealthCenter: z.infer<typeof S.WealthCenter> = {
  report: {
    workspaceId: "ws-demo", operatingStage: "VALIDATING",
    verifiedFinancials: { grossSalesCents: 0, collectedRevenueCents: 0, settledCashCents: 0, refundsCents: 0, chargebacksCents: 0, paymentFeesCents: 0, providerCostsCents: 0, operatingExpensesCents: 0, netProfitCents: 0 },
    milestones: [
      { id: "m1_first_profitable_sale", label: "First verified profitable sale", targetMonthlyProfitCents: 1, currentVerifiedProfitCents: 0, remainingGapCents: 1, achieved: false, aspirationalOnly: false, requiredSalesVolumeAtUnitMargin: null, confidence: "evidence_pending", nextRecommendedAction: "Synthetic example: verify one real paid order." },
      { id: "m9_500k_monthly_profit", label: "$500,000 monthly profit", targetMonthlyProfitCents: 50_000_000, currentVerifiedProfitCents: 0, remainingGapCents: 50_000_000, achieved: false, aspirationalOnly: true, requiredSalesVolumeAtUnitMargin: null, confidence: "aspirational", nextRecommendedAction: "Synthetic example: a goal, not a forecast." },
    ],
    activeVenturesCount: 0, capturedIdeasCount: 2, artCollectionsCount: 0, validatedPlaybooksCount: 0,
    aspirationalDisclosure: "Synthetic data. Targets are goals, never forecasts or results.", generatedAt: iso(4),
  },
};
export const wealthReadiness: z.infer<typeof S.WealthReadiness> = {
  readiness: {
    workspaceId: "ws-demo", fullyAutonomousReady: false,
    dimensions: { productReadiness: "UNVERIFIED", funnelReadiness: "UNVERIFIED", paymentReadiness: "BLOCKED", fulfillmentReadiness: "UNVERIFIED", customerSupportReadiness: "UNVERIFIED", distributionReadiness: "UNVERIFIED", financialReadiness: "UNVERIFIED", securityReadiness: "PARTIALLY_VERIFIED", automationReadiness: "SIMULATED", operationalReadiness: "UNVERIFIED" },
    evidenceSummary: { activeProductsCount: 0, publishedVerifiedFunnelsCount: 0, verifiedPaidOrdersCount: 0, deliveryRecordsCount: 0, activePlaybooksCount: 0 },
    evaluatedAt: iso(4),
  },
};
export const wealthVentures: z.infer<typeof S.WealthVentures> = { ventures: [] };
export const artCollections: z.infer<typeof S.ArtCollections> = { collections: [] };
export const playbooks: z.infer<typeof S.Playbooks> = { playbooks: [] };
export const businessTypes: z.infer<typeof S.BusinessTypes> = {
  workspaceId: "ws-demo",
  businessTypes: [
    { id: "kdp_publishing", priority: "P0", displayName: "KDP Publishing", defaultBrand: "TRINITY_PRESS", description: "Synthetic example: books published by hand on KDP.", candidateMarketplaces: ["kdp"] },
    { id: "digital_courses", priority: "P1", displayName: "Digital Courses", defaultBrand: "TRINITY_ACADEMY", description: "Synthetic example: self-paced courses.", candidateMarketplaces: ["gumroad"] },
  ],
  brands: [{ id: "TRINITY_PRESS", displayName: "TRINITY PRESS", focus: "Books and publishing" }, { id: "TRINITY_ACADEMY", displayName: "TRINITY ACADEMY", focus: "Courses and education products" }],
};
export const businesses: z.infer<typeof S.Businesses> = { businesses: businessEntities };
export const marketplaces: z.infer<typeof S.Marketplaces> = {
  marketplaces: [
    { definition: { id: "kdp", displayName: "Amazon KDP", requiredCredentialKeys: [], setupInstructions: "Synthetic example: published by hand; reports imported as files.", manualOnly: true, capabilities: { apiListing: false, apiOrdersRead: false, apiPayoutsRead: false, manualPublishing: true, reportImport: true } }, connection: null, apiConnected: false },
    { definition: { id: "etsy", displayName: "Etsy", requiredCredentialKeys: ["ETSY_API_KEY", "ETSY_SHOP_ID"], setupInstructions: "Synthetic example: needs a shop and its keys on the server.", manualOnly: false, capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: true, manualPublishing: true, reportImport: true } }, connection: null, apiConnected: false },
  ],
  connections: [],
};
export const pilotCatalogue: z.infer<typeof S.PilotCatalogue> = {
  pilots: [{
    id: "pilot-sample-coloring", kind: "coloring_book", businessTypeId: "kdp_publishing", brandId: "TRINITY_PRESS", title: "Synthetic sample colouring book", status: "spec_only_not_for_publication",
    isSample: true, targetMarketplaces: ["kdp"], planningPriceMinor: 0, currency: "USD", contents: ["Synthetic example: 30 line-art pages"], productionChecklist: ["Synthetic example: owner reviews every page"],
    fixtureAssets: [{ filename: "page-01.spec.txt", role: "illustration_spec", isSample: true, sampleDescriptor: "SAMPLE FIXTURE — NOT FINISHED ARTWORK.", sha256: "0".repeat(64) }],
  }],
  honesty: SYN,
};
export const agenticCatalog: z.infer<typeof S.AgenticCatalog> = { catalog: { catalogSchemaVersion: "1.0.0", workspaceId: "ws-demo", generatedAt: iso(3), offers: [] } };
export const ventureUpstreams: z.infer<typeof S.VentureUpstreams> = {
  upstreams: [{ id: "sample-upstream", name: "Sample upstream", pinnedSha: "0000000000000000000000000000000000000000", license: "MIT", verdict: "concepts_only_independent_implementation", auditedReadOnly: true, executed: false, vendored: false, installerRun: false, integrationMode: "Synthetic example: read only, never run.", notes: [] }],
  honesty: SYN,
};
export const ventureServices: z.infer<typeof S.VentureServices> = {
  services: [{ id: "svc-sample", name: "Synthetic sample service", brand: "TRINITY_LABS", category: "research", deliveryModel: "one_time", priceRangeMinor: { min: 0, max: 0, currency: "USD" }, priceStatus: "proposed_not_verified", priceConfigurable: true, upstreamPowered: false, licenseGateRequired: false, description: "Synthetic example. No price here is a market rate." }],
  honesty: SYN,
};
export const ventureSchedules: z.infer<typeof S.VentureSchedules> = {
  schedules: [{ id: "daily-venture-pulse", cadence: "daily", title: "Daily venture pulse", description: "Synthetic example: a definition only; nothing runs in demo mode.", autoExternalCampaign: false, autoBusinessCreation: false, requiresOwnerApprovalForExternalAction: true, outputs: ["pulse report"] }],
  honesty: SYN,
};
export const licenseDecisions: z.infer<typeof S.LicenseDecisions> = {
  upstreams: [{ id: "sample-upstream", name: "Sample upstream", license: "AGPL-3.0-only", pinnedRevision: "0000000000000000000000000000000000000000", copyleftOrRestricted: true, recommendedDecision: "approved_independent", obligations: ["Synthetic example: keep licence notices"], commercialOption: "Synthetic example", initialState: "awaiting_license_review", effectiveState: "awaiting_license_review", signedDecision: null }],
  ownerSignOff: "Synthetic example: nothing has been signed in demo mode.", honesty: SYN,
};
export const commissioning: z.infer<typeof S.Commissioning> = {
  providers: [{ provider: "dataforseo", enabled: false, configured: false, ready: false, authMode: "none", outboundEnabled: false, blockers: ["Synthetic example: no credentials configured", "daily cap is 0 (blocked by default)"], guidance: ["Set caps before the first call"] }],
  anyReady: false, networkCallsMade: 0, honesty: SYN,
};
export const quantRiskPolicy: z.infer<typeof S.QuantRiskPolicy> = {
  riskLimits: {
    maxOrderNotional: 0, maxPositionNotional: 0, maxGrossExposurePct: 0, maxAssetExposurePct: 0, maxSectorExposurePct: 0, maxDailyLoss: 0, maxDrawdownPct: 0,
    maxOrdersPerHour: 0, maxOpenOrders: 0, minCashReserve: 0, universe: [], authorizedStrategies: [], authorizedAccounts: [],
    capabilities: { allowShort: false, allowLeverage: false, allowMargin: false, allowOptions: false, allowFutures: false, allowDerivatives: false, approvedCryptoSymbols: [] },
  },
  mode: "paper", liveEnabled: false, halts: [],
};
export const quantUpstream: z.infer<typeof S.QuantUpstream> = {
  repo: "example/sample-strategies", pinnedSha: "0000000000000000000000000000000000000000", license: "MIT", integration: "isolated_adapter_original_reimplementation",
  strategies: [{ id: "sample-momentum", name: "Synthetic sample strategy", methodologySummary: "Synthetic example. No result exists.", instruments: ["equities"], frequency: "daily", limitations: ["Not run"], costs: "Not measured", risk: "Not measured", classification: "research_only", certificationStatus: "not_certified", liveCertified: false }],
  certificationMatrix: [{ id: "sample-momentum", classification: "research_only", certificationStatus: "not_certified", liveCertified: false, backtest: "not_run", outOfSample: "not_run", paper: "not_run" }],
  bots: [], desks: [], honesty: SYN,
};
export const quantBrokers: z.infer<typeof S.QuantBrokers> = {
  brokers: [{ id: "sample-broker", name: "Synthetic sample broker", supportedAssetClasses: ["equities"], geographicRestrictions: "Synthetic example: the broker must confirm eligibility.", accountRequirements: "Synthetic example", authMethod: "Not configured", orderTypes: ["market", "limit"], feesNote: "Not verified", tradingHours: "Not verified", sandboxAvailability: "none", paperFirst: true, defaultEnvironment: "none", reconciliation: { supported: false, method: "none" } }],
  mode: "paper", liveEnabled: false, honesty: SYN,
};
export const quantDesk: z.infer<typeof S.QuantDesk> = {
  coordinator: "APEX Head of Quant Desk", mode: "paper", liveEnabled: false,
  workflows: [{ id: "quant-daily", cadence: "daily", coordinator: "APEX Head of Quant Desk", mode: "paper", checkpoints: ["data-integrity-pass", "risk-check-pass"], steps: [{ id: "data-refresh", description: "Synthetic example: nothing runs in demo mode.", marketCalendar: "exchange calendar", costMinimization: "free models first" }] }],
  sentinelChecklist: ["mathematics", "data_integrity", "costs"],
  omniRoutePolicy: { order: ["verified_free", "self_hosted", "neokens_paid"], neokensDailyCapUsd: 0, prepaidOnly: true, autoTopUp: false, selectionCriteria: ["capability", "cost"], brokerCredentialsAccessibleToResearchModels: false, untestedCompatibilityClaimed: false },
};
export const quantDivision: z.infer<typeof S.QuantDivision> = {
  report: {
    divisionId: "trinity-quant", mode: "paper", environment: "paper", tradingCapital: 0, verifiedBusinessRevenue: 0, operatingProfit: 0, availableBusinessCash: 0,
    capitalDeposits: 0, capitalWithdrawals: 0, transfersIn: 0, transfersOut: 0, netCapitalContributed: 0, verifiedTradingLosses: 0, operationalExpenses: 0, profitDistributions: 0,
    simulatedPnl: { amount: 0, includedInRevenue: false, includedInOperatingProfit: false, includedInAvailableCash: false },
    riskBudget: { maxTradingCapital: 0, maxOperationalExpenses: 0, maxVerifiedLoss: 0, capitalUtilization: 0, remainingCapitalCapacity: 0, remainingOperationalExpenseBudget: 0, verifiedLossBudgetBreached: false },
    entryCount: 0, disclaimer: "Synthetic data. Simulated results are never revenue.",
  },
  honesty: SYN,
};
export const recoverableSessions: z.infer<typeof S.RecoverableSessions> = { sessions: [] };
export const integrityJourneys: z.infer<typeof S.IntegrityJourneys> = {
  journeys: [
    { journeyId: "J01", title: "Owner signs in (synthetic example)", status: "sandbox_verified", verificationMethod: "automated test", evidenceRef: "synthetic", blockerReason: null },
    { journeyId: "J02", title: "First paid order (synthetic example)", status: "externally_blocked", verificationMethod: "none yet", evidenceRef: "synthetic", blockerReason: "Synthetic example: no payment provider is configured." },
  ],
};
export const releaseGate: z.infer<typeof S.ReleaseGate> = {
  gate: { approvedForProduction: false, evaluatedAt: iso(2), blockingReasons: ["Synthetic example: 1 journey is blocked from outside."], checks: [{ gateId: "G1", name: "No failed journey", passed: true, detail: "Synthetic example" }, { gateId: "G2", name: "No journey blocked from outside", passed: false, detail: "Synthetic example" }] },
};


export const prospectDetail = (prospectId: string): z.infer<typeof S.ProspectDetail> => {
  const p = prospects.prospects.find((x) => x.id === prospectId) ?? prospects.prospects[0]!;
  const reasons = [...(p.suppressed ? ["Prospect is suppressed / opted out"] : []), ...(p.contactChannel ? [] : ["No verified contact channel available"])];
  return {
    detail: {
      prospect: { ...p, scoreBreakdown: { fit: 30, reach: 22, evidence: 30 }, createdAt: iso(2000) },
      marketProfile: markets.markets.find((m) => m.countryCode === p.country) ?? markets.markets[0]!,
      communicationEligibility: { eligible: reasons.length === 0, blockedBySuppression: p.suppressed, regulatoryFramework: "Synthetic example", reasons },
      previews: [],
      nextRecommendedAction: p.suppressed ? "Do not contact (suppressed)" : "Synthetic example: evaluate the business case before any preview.",
    },
  };
};
export const acquisitionRoles: z.infer<typeof S.AcquisitionRoles> = {
  roles: [{ agentId: "agent-prospect-research", name: "Prospect research (synthetic example)", mission: "Synthetic example: finds public businesses that fit.", responsibility: "Research only", toolAllowlist: [], maxAutonomyLevel: 1, maxCostCentsPerRun: 0, maxTurns: 10 }],
  count: 1,
};
export const showroomCatalog: z.infer<typeof S.ShowroomCatalog> = {
  brandPreset: "atome_design",
  palettes: [{ index: 0, name: "Warm neutrals (synthetic example)", description: "Synthetic example", colors: ["#F7F4EE", "#EAE2D5", "#D6C5B0"] }],
  rooms: ["Living room"], styles: ["Minimal"], concepts: ["Essential"],
  catalog: [{ id: "sample-sofa", sku: "SMP-SOF-01", name: "Sample sofa (synthetic example)", category: "Sofa", finish: "Synthetic example", price: 0, currency: "USD", brandPreset: "atome_design" }],
};

// BT-16 write replies: demo mode refuses these actions, so these fixtures exist only to pin the shapes.
export const emergencyControl: z.infer<typeof S.EmergencyControl> = {
  control: {
    scopeType: "workspace", scopeId: WS, halted: false,
    reason: "Synthetic example: nothing was halted or resumed.", updatedBy: "demo-owner", updatedAt: iso(60),
  },
};
export const memoryCorrection: z.infer<typeof S.MemoryCorrection> = {
  correction: {
    supersededMemoryId: "mem-1",
    correctedRecord: {
      schemaVersion: 1, id: "mem-1-corrected", workspaceId: WS, category: "personal",
      epistemicType: "verified_fact", provenance: "owner_correction:reusable_preference:mem-1",
      confidence: 1, sensitivity: "internal",
      content: "Synthetic example: briefings short, before 8:00.", createdAt: iso(30),
    },
    correctionScope: "reusable_preference",
  },
};
export const memoryForgotten: z.infer<typeof S.MemoryForgotten> = {
  forgotten: { forgottenMemoryId: "mem-3", archived: true },
};
export const skillAutoBuild: z.infer<typeof S.SkillAutoBuild> = {
  built: {
    reusedExistingSkillId: null, procedureId: "proc-demo-1", skillId: "demo.synthetic-skill",
    version: "1.0.0", lifecycleState: "CERTIFIED", requiresOwnerActivation: true,
    generatedSkillMarkdown: "# Synthetic example skill\n\nNothing was built in demo mode.",
  },
};
export const skillsEmergencyPaused: z.infer<typeof S.SkillsEmergencyPaused> = {
  paused: { pausedCount: 0, scope: "workspace", workspaceId: WS },
};
export const quantEmergency: z.infer<typeof S.QuantEmergency> = { resumed: false, halts: [] };


// ---- Phone frontend-completion routes: synthetic, mirroring the server's fail-closed
// honesty (nothing connected, uploaded, delivered or sold). Write replies below exist
// only to pin their shapes; demo mode refuses those calls. ----
export const pauseState: z.infer<typeof S.PauseState> = {
  controls: emergencyState.controls, halted: false,
  trading: { mode: "paper", liveEnabled: false, halts: [] },
  skills: { paused: [], pausedCount: 0 },
};
export const studioProjects: z.infer<typeof S.StudioProjects> = {
  projects: [{
    id: "campaign-demo-1", projectId: "demo-project-1",
    title: "ACTION LAB launch images (synthetic example)",
    commercialObjective: "Synthetic example: launch creative, nothing generated.",
    status: "draft", budgetCapCents: 0, createdAt: iso(300), updatedAt: iso(120),
  }],
};
export const studioAssets: z.infer<typeof S.StudioAssets> = {
  assets: [{
    id: "asset-demo-1", assetType: "image", filename: "synthetic-example.png", mimeType: "image/png",
    byteSize: 0, sha256: "0".repeat(64), version: 1, createdAt: iso(120), updatedAt: iso(120),
  }],
  mediaJobs: [],
};
export const studioEvaluations: z.infer<typeof S.StudioEvaluations> = {
  evaluations: [{
    id: "eval-demo-1", targetType: "creative_asset", targetId: "asset-demo-1", inspector: "SENTINEL",
    passed: false, criticalDefects: ["Synthetic example: no real file was inspected."],
    evidenceSummary: "Synthetic example only.", inspectedAt: iso(60),
    scoresByCriterion: null,
    scoresNote: "per-criterion scores are not stored; only pass/defects/evidence are recorded",
  }],
};
export const studioAssetSignedDownload: z.infer<typeof S.StudioAssetSignedDownload> = {
  download: {
    kind: "asset", assetId: "asset-demo-1", filename: "synthetic-example.png", sha256: "0".repeat(64),
    token: "demo-token-not-a-real-link", expiresAt: inHours(1),
    delivery: "token_only_object_storage_uncommissioned",
    note: "Synthetic example: demo mode mints no token and serves no file.",
  },
};
export const kdpPackageSignedDownload: z.infer<typeof S.KdpPackageSignedDownload> = {
  download: {
    kind: "kdp_package_file", projectId: "kdp-1", packageId: "kdp-package-demo-1", fileRole: "interior_pdf",
    filename: "synthetic-interior.pdf", sha256: "0".repeat(64), manifestSha256: "0".repeat(64),
    status: "manual_required", token: "demo-token-not-a-real-link", expiresAt: inHours(1),
    delivery: "token_only_object_storage_uncommissioned",
    note: "Synthetic example: demo mode mints no token and serves no file.",
  },
};
export const kdpChecklist: z.infer<typeof S.KdpChecklist> = {
  projectId: "kdp-1", packageId: "kdp-package-demo-1",
  checklist: [{ step: "Upload interior", detail: "Done by hand in KDP. TRI never uploads.", done: false }],
};
export const ghlSyncRecords: z.infer<typeof S.GhlSyncRecords> = {
  records: [],
  honesty: "Synthetic data. No GoHighLevel sub-account is connected, so nothing has been synced.",
};
export const commerceOrders: z.infer<typeof S.CommerceOrders> = { orders: [] };
export const marketingCampaigns: z.infer<typeof S.MarketingCampaigns> = {
  revenueCampaigns: [],
  creativeCampaigns: [{
    id: "campaign-demo-1", title: "ACTION LAB launch images (synthetic example)",
    commercialObjective: "Synthetic example: nothing is running.", status: "draft",
    budgetCapCents: 0, createdAt: iso(300), updatedAt: iso(120),
  }],
};
export const marketingBrands: z.infer<typeof S.MarketingBrands> = {
  brands: [{
    id: "brand-demo-1", brandName: "TRINITY PRESS (synthetic example)",
    positioning: "Synthetic example brand profile.", voiceTone: "plain",
    palette: {}, typography: {}, prohibitedElements: [], approvedClaims: [],
    createdAt: iso(300), updatedAt: iso(120),
  }],
};
export const youtubeShorts: z.infer<typeof S.YoutubeShorts> = {
  shorts: [],
  honesty: "Synthetic data. No Short is scheduled, uploaded or measured.",
};
export const youtubeStatus: z.infer<typeof S.YoutubeStatus> = {
  connected: false, oauthConfigured: false, state: "uncommissioned_no_youtube_oauth",
  channel: null, uploads: null, metrics: null, plansCount: 1,
  rightsLedger: "plans carry rightsValidated/licenseType; no platform rights read-back exists",
  note: "Synthetic data. No channel is connected and no upload or metric is claimed.",
};
export const commerceCustomers: z.infer<typeof S.CommerceCustomers> = { customers: [] };
export const commerceFunnels: z.infer<typeof S.CommerceFunnels> = { funnels: [] };
export const storefront: z.infer<typeof S.Storefront> = {
  products: [], listings: [], funnels: [], previewAssets: [],
};
export const calendarEvents: z.infer<typeof S.CalendarEvents> = {
  events: [{
    id: "event-demo-1", title: "Review the week (synthetic example)", startsAt: inHours(24),
    endsAt: null, timezone: "America/Bogota", source: "manual_tri", externalRef: null,
    lastSyncedAt: null, reminderMinutesBefore: null, createdBy: "demo-owner",
    createdAt: iso(120), updatedAt: iso(120),
  }],
  sync: {
    state: "not_connected", provider: null, lastSyncedAt: null,
    note: "Manual TRI events only. No Google/Apple calendar is connected; nothing here is synced.",
  },
};
export const calendarEventCreated: z.infer<typeof S.CalendarEventCreated> = {
  event: {
    id: "event-demo-1", title: "Review the week (synthetic example)", startsAt: inHours(24),
    source: "manual_tri", lastSyncedAt: null,
  },
};
export const apexThreads: z.infer<typeof S.ApexThreads> = {
  threads: [{
    id: "thread-demo-1", title: "Synthetic example thread", createdBy: "demo-owner",
    messageCount: 0, createdAt: iso(120), updatedAt: iso(120),
  }],
};
export const apexThreadCreated: z.infer<typeof S.ApexThreadCreated> = {
  thread: { id: "thread-demo-1", title: "Synthetic example thread", createdAt: iso(120), updatedAt: iso(120) },
};
export const apexThreadDetail: z.infer<typeof S.ApexThreadDetail> = {
  thread: { id: "thread-demo-1", title: "Synthetic example thread", createdBy: "demo-owner", createdAt: iso(120), updatedAt: iso(120) },
  messages: [],
};
export const apexThreadMessageCreated: z.infer<typeof S.ApexThreadMessageCreated> = {
  message: { id: "message-demo-1", threadId: "thread-demo-1", role: "owner", missionId: null, createdAt: iso(60) },
};
export const apexThreadDeleted: z.infer<typeof S.ApexThreadDeleted> = { id: "thread-demo-1", deleted: true };
export const uploadSigned: z.infer<typeof S.UploadSigned> = {
  intentId: "upload-demo-1", token: "demo-token-not-a-real-link", expiresAt: inHours(1),
  status: "awaiting_bytes", storage: "object_storage_uncommissioned_metadata_only",
  note: "Synthetic example: demo mode accepts no file.",
};
export const uploadComplete: z.infer<typeof S.UploadComplete> = {
  intentId: "upload-demo-1", status: "completed", assetId: "asset-demo-1", deduplicated: false,
  storage: "metadata_only_object_storage_uncommissioned",
};
export const personalConnectors: z.infer<typeof S.PersonalConnectors> = {
  connectors: [
    { id: "personal_calendar", label: "Personal calendar", state: "not_connected", consentScope: "owner_personal_only", lastSyncedAt: null, businessDataMixed: false },
    { id: "personal_inbox", label: "Personal inbox", state: "not_connected", consentScope: "owner_personal_only", lastSyncedAt: null, businessDataMixed: false },
    { id: "personal_schedule", label: "Personal schedule", state: "not_connected", consentScope: "owner_personal_only", lastSyncedAt: null, businessDataMixed: false },
  ],
  quietHours: { start: "20:00", end: "06:00", source: "server_default_proactive_evaluator" },
  honesty: "Synthetic data. No personal connector is commissioned; no personal data is read or synced.",
};
export const pushStatus: z.infer<typeof S.PushStatus> = {
  registeredTokens: 0, sending: "uncommissioned_no_firebase_config",
  closedAppAlerts: false, callLikeRinging: false,
  note: "Synthetic data. Alerts while TRI is closed are not sent.",
};

/** Every fixture with the contract it must satisfy; the demo test parses each one. */
export const fixtureChecks: [string, z.ZodType, unknown][] = [
  ["workspaces", S.WorkspaceList, workspaces], ["briefing.es", S.BriefingResponse, briefing.es], ["briefing.en", S.BriefingResponse, briefing.en],
  ["approvals", S.ApprovalList, { approvals: approvalsAll }], ["integrations", S.IntegrationsHealth, integrations], ["auditLogs", S.AuditLogs, auditLogs],
  ["heartbeats", S.Heartbeats, heartbeats], ["hermesSessions", S.HermesSessions, hermesSessions], ["agents", S.AgentList, agents],
  ["agentReadiness", S.AgentReadiness, agentReadiness], ["teams", S.Teams, teams], ["modelReadiness", S.ModelReadiness, modelReadiness],
  ["routingDashboard", S.RoutingDashboard, routingDashboard], ["providersHealth", S.ProvidersHealth, providersHealth], ["integrity", S.IntegrityDashboard, integrity],
  ["platformCapabilities", S.PlatformCapabilities, platformCapabilities], ["securityPosture", S.SecurityPosture, securityPosture], ["pnl", S.PnlResponse, pnl],
  ["weeklyReview", S.WeeklyReview, weeklyReview], ["memory", S.MemoryList, memory], ["memoryConflicts", S.MemoryConflicts, memoryConflicts],
  ["memoryExplain", S.MemoryExplain, memoryExplain("x")], ["goals", S.Goals, goals], ["ideas", S.Ideas, ideas], ["decisions", S.Decisions, decisions],
  ["inbox", S.Inbox, inbox], ["search", S.SearchResults, search], ["revenueOverview", S.RevenueOverview, revenueOverview], ["offers", S.Offers, offers], ["business", S.BusinessDetail, business("biz-press")], ["financeReport", S.FinanceReport, financeReport("actual")],
  ["venturesStatus", S.VenturesStatus, venturesStatus], ["venturesPilots", S.VenturesPilots, venturesPilots],
  ["opportunities", S.Opportunities, opportunities], ["kdpProjects", S.KdpProjects, kdpProjects], ["kdpPackages", S.KdpPackages, kdpPackages], ["products", S.Products, products],
  ["quantStatus", S.QuantStatus, quantStatus], ["quantStrategies", S.QuantStrategies, quantStrategies], ["quantBots", S.QuantBots, quantBots],
  ["quantOrders", S.QuantOrders, quantOrders], ["quantExperiments", S.QuantExperiments, quantExperiments], ["growthStatus", S.GrowthStatus, growthStatus],
  ["growthPilots", S.GrowthPilots, growthPilots], ["acquisitionDashboard", S.AcquisitionDashboard, acquisitionDashboard], ["prospects", S.Prospects, prospects],
  ["ghlCapabilities", S.GhlCapabilities, ghlCapabilities], ["youtubePlans", S.YoutubePlans, youtubePlans], ["creativeTaste", S.CreativeTaste, creativeTaste], ["skillDashboard", S.SkillDashboard, skillDashboard],
  ["skillTemplates", S.SkillTemplates, skillTemplates], ["workflowCatalog", S.WorkflowCatalog, workflowCatalog], ["scheduleCatalog", S.ScheduleCatalog, scheduleCatalog],
  ["pushTokens", S.PushTokens, pushTokens], ["missions", S.MissionList, missions], ["missionDetail", S.MissionDetail, missionDetail], ["emergencyState", S.EmergencyState, emergencyState], ["healthLive", S.HealthLive, healthLive], ["healthReady", S.HealthReady, healthReady],
  ["apifyActors", S.ApifyActors, apifyActors],
  ["markets", S.Markets, markets],
  ["unitEconomics", S.UnitEconomics, unitEconomics],
  ["pilotReport", S.PilotReport, pilotReport],
  ["portfolio", S.Portfolio, portfolio],
  ["growthUpstreams", S.GrowthUpstreams, growthUpstreams],
  ["forecastVsActual", S.ForecastVsActual, forecastVsActual],
  ["wealthCenter", S.WealthCenter, wealthCenter],
  ["wealthReadiness", S.WealthReadiness, wealthReadiness],
  ["wealthVentures", S.WealthVentures, wealthVentures],
  ["artCollections", S.ArtCollections, artCollections],
  ["playbooks", S.Playbooks, playbooks],
  ["businessTypes", S.BusinessTypes, businessTypes],
  ["businesses", S.Businesses, businesses],
  ["marketplaces", S.Marketplaces, marketplaces],
  ["pilotCatalogue", S.PilotCatalogue, pilotCatalogue],
  ["agenticCatalog", S.AgenticCatalog, agenticCatalog],
  ["ventureUpstreams", S.VentureUpstreams, ventureUpstreams],
  ["ventureServices", S.VentureServices, ventureServices],
  ["ventureSchedules", S.VentureSchedules, ventureSchedules],
  ["licenseDecisions", S.LicenseDecisions, licenseDecisions],
  ["commissioning", S.Commissioning, commissioning],
  ["quantRiskPolicy", S.QuantRiskPolicy, quantRiskPolicy],
  ["quantUpstream", S.QuantUpstream, quantUpstream],
  ["quantBrokers", S.QuantBrokers, quantBrokers],
  ["quantDesk", S.QuantDesk, quantDesk],
  ["quantDivision", S.QuantDivision, quantDivision],
  ["recoverableSessions", S.RecoverableSessions, recoverableSessions],
  ["integrityJourneys", S.IntegrityJourneys, integrityJourneys],
  ["releaseGate", S.ReleaseGate, releaseGate],
  ["prospectDetail", S.ProspectDetail, prospectDetail("prospect-sample-2")], ["acquisitionRoles", S.AcquisitionRoles, acquisitionRoles], ["learningRecords", S.LearningRecords, learningRecords], ["showroomCatalog", S.ShowroomCatalog, showroomCatalog],
  ["ideaCreated", S.IdeaCreated, ideaCreated], ["emergencyControl", S.EmergencyControl, emergencyControl],
  ["memoryCorrection", S.MemoryCorrection, memoryCorrection], ["memoryForgotten", S.MemoryForgotten, memoryForgotten],
  ["skillAutoBuild", S.SkillAutoBuild, skillAutoBuild], ["skillsEmergencyPaused", S.SkillsEmergencyPaused, skillsEmergencyPaused],
  ["quantEmergency", S.QuantEmergency, quantEmergency],
  ["pauseState", S.PauseState, pauseState], ["studioProjects", S.StudioProjects, studioProjects],
  ["studioAssets", S.StudioAssets, studioAssets], ["studioEvaluations", S.StudioEvaluations, studioEvaluations],
  ["studioAssetSignedDownload", S.StudioAssetSignedDownload, studioAssetSignedDownload],
  ["kdpPackageSignedDownload", S.KdpPackageSignedDownload, kdpPackageSignedDownload],
  ["kdpChecklist", S.KdpChecklist, kdpChecklist], ["ghlSyncRecords", S.GhlSyncRecords, ghlSyncRecords],
  ["commerceOrders", S.CommerceOrders, commerceOrders], ["marketingCampaigns", S.MarketingCampaigns, marketingCampaigns],
  ["marketingBrands", S.MarketingBrands, marketingBrands], ["youtubeShorts", S.YoutubeShorts, youtubeShorts],
  ["youtubeStatus", S.YoutubeStatus, youtubeStatus], ["commerceCustomers", S.CommerceCustomers, commerceCustomers],
  ["commerceFunnels", S.CommerceFunnels, commerceFunnels], ["storefront", S.Storefront, storefront],
  ["calendarEvents", S.CalendarEvents, calendarEvents], ["calendarEventCreated", S.CalendarEventCreated, calendarEventCreated],
  ["apexThreads", S.ApexThreads, apexThreads], ["apexThreadCreated", S.ApexThreadCreated, apexThreadCreated],
  ["apexThreadDetail", S.ApexThreadDetail, apexThreadDetail],
  ["apexThreadMessageCreated", S.ApexThreadMessageCreated, apexThreadMessageCreated],
  ["apexThreadDeleted", S.ApexThreadDeleted, apexThreadDeleted], ["uploadSigned", S.UploadSigned, uploadSigned],
  ["uploadComplete", S.UploadComplete, uploadComplete], ["personalConnectors", S.PersonalConnectors, personalConnectors],
  ["pushStatus", S.PushStatus, pushStatus],
];
