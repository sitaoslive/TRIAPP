import type { Http } from "./http";
import { newIdempotencyKey } from "./outbox";
import * as S from "./schemas";

type Signal = { signal?: AbortSignal };
/** A write that may carry a repeat-safe key (BT-14); minted fresh when the caller holds none. */
type Keyed = Signal & { idempotencyKey?: string };

/**
 * Every call the app makes, one function per TRIAPP route, with reply shapes pinned in schemas.ts from the
 * handlers. Routes not yet shown on a screen stay handler-defined until pinned (ticket BT-16).
 */
export function createApi(http: Http) {
  const get = <T>(path: string, schema: import("zod").ZodType<T>, query?: Record<string, string | number | boolean | undefined>, opt?: Signal) =>
    http.request<T>({ path, schema, query, signal: opt?.signal });
  const post = <T>(path: string, schema: import("zod").ZodType<T>, body: unknown, opt?: Keyed) =>
    http.request<T>({ method: "POST", path, schema, body, signal: opt?.signal, idempotencyKey: opt?.idempotencyKey });
  const del = <T>(path: string, schema: import("zod").ZodType<T>, body: unknown, opt?: Signal) =>
    http.request<T>({ method: "DELETE", path, schema, body, signal: opt?.signal });
  /** The caller's held key when there is one (a resend then dedups), otherwise a fresh key for this attempt. */
  const keyed = (opt?: Keyed): Keyed => ({ ...opt, idempotencyKey: opt?.idempotencyKey ?? newIdempotencyKey() });
  const ws = (workspaceId: string) => ({ workspaceId });

  return {
    // Health (no token)
    healthLive: (opt?: Signal) => http.request({ path: "/health/live", schema: S.HealthLive, auth: false, timeoutMs: 8000, signal: opt?.signal }),
    healthReady: (opt?: Signal) => http.request({ path: "/health/ready", schema: S.HealthReady, auth: false, timeoutMs: 8000, signal: opt?.signal }),

    // Auth
    login: (email: string, password: string) =>
      http.request({ method: "POST", path: "/v1/auth/login", schema: S.LoginResponse, body: { email, password }, auth: false }),
    session: (opt?: Signal) => get("/v1/auth/session", S.SessionResponse, undefined, opt),
    refresh: () => post("/v1/auth/refresh", S.LoginResponse, {}),
    logout: () => post("/v1/auth/logout", S.LogoutResponse, {}),

    // Devices
    pushTokens: (opt?: Signal) => get("/v1/devices/push-token", S.PushTokens, undefined, opt),
    registerPushToken: (token: string) => post("/v1/devices/push-token", S.PushRegistered, { platform: "android", token }),

    // Workspaces
    workspaces: (opt?: Signal) => get("/v1/workspaces", S.WorkspaceList, undefined, opt),
    createWorkspace: (name: string, slug: string) => post("/v1/workspaces", S.WorkspaceCreated, { name, slug }),

    // APEX
    briefing: (workspaceId: string, lang: "es" | "en", opt?: Signal) =>
      get("/v1/apex/briefing", S.BriefingResponse, { workspaceId, type: "morning", lang }, opt),
    decisions: (workspaceId: string, opt?: Signal) => get("/v1/apex/decisions", S.Decisions, ws(workspaceId), opt),
    command: (workspaceId: string, command: string, opt?: Keyed & { threadId?: string }) =>
      post("/v1/jarvis/command", S.JarvisResponse,
        { workspaceId, command, ...(opt?.threadId ? { threadId: opt.threadId } : {}) }, keyed(opt)),
    /** Advisory mode of the same route: TRIAPP sends the text to its own model, with no tools, and executes nothing. */
    advise: (workspaceId: string, command: string, language: "es" | "en", opt?: Keyed & { threadId?: string }) =>
      post("/v1/jarvis/command", S.JarvisResponse,
        { workspaceId, command, ...(opt?.threadId ? { threadId: opt.threadId } : {}),
          conversation: { externalConsent: true, language, history: [] } }, keyed(opt)),

    // Voice (turn-based: the server takes a transcript, not audio)
    voiceStart: (workspaceId: string, language: "es" | "en") => post("/v1/voice/sessions", S.VoiceSessionResponse, { workspaceId, language }),
    voiceUtterance: (sessionId: string, transcript: string, opt?: Signal) =>
      post("/v1/voice/utterance", S.VoiceUtteranceResponse, { sessionId, transcript }, opt),
    voiceInterrupt: (sessionId: string) => post("/v1/voice/interrupt-audio", S.VoiceSessionResponse, { sessionId }),
    voiceCancel: (sessionId: string) => post("/v1/voice/cancel-operation", S.VoiceSessionResponse, { sessionId }),
    voiceNegotiate: (input: {
      microphonePermissionGranted: boolean; streamingSttAvailable: boolean; streamingTtsAvailable: boolean;
      measuredRttMs: number; bilingualMode: "es" | "en" | "mixed";
    }) => post("/v1/voice/negotiate-mode", S.VoiceNegotiation, input),

    // Approvals and control
    approvals: (workspaceId: string, status: "pending" | "approved" | "rejected" | "expired" | undefined, opt?: Signal) =>
      get("/v1/approvals", S.ApprovalList, { workspaceId, status }, opt),
    decideApproval: (input: { workspaceId: string; approvalId: string; decision: "approved" | "rejected"; reason: string; idempotencyKey?: string }) => {
      const { idempotencyKey, ...body } = input;
      return post("/v1/approvals/decide", S.ApprovalResponse, body, keyed({ idempotencyKey }));
    },
    emergencyWorkspace: (workspaceId: string, halted: boolean, reason: string, opt?: Keyed) =>
      post("/v1/controls/emergency", S.EmergencyControl,
        { workspaceId, scopeType: "workspace", scopeId: workspaceId, halted, reason }, keyed(opt)),
    emergencyState: (workspaceId: string, opt?: Signal) => get("/v1/controls/emergency", S.EmergencyState, ws(workspaceId), opt),
    missions: (workspaceId: string, opt?: Signal) => get("/v1/missions", S.MissionList, ws(workspaceId), opt),
    missionDetail: (workspaceId: string, missionId: string, opt?: Signal) =>
      get("/v1/missions/detail", S.MissionDetail, { workspaceId, missionId }, opt),
    auditLogs: (workspaceId: string, opt?: Signal) => get("/v1/audit-logs", S.AuditLogs, ws(workspaceId), opt),

    // Agents, NEXUS, Hermes
    agents: (opt?: Signal) => get("/v1/agents", S.AgentList, { scope: "all" }, opt),
    agentReadiness: (workspaceId: string, opt?: Signal) => get("/v1/agents/readiness", S.AgentReadiness, ws(workspaceId), opt),
    teams: (opt?: Signal) => get("/v1/teams", S.Teams, undefined, opt),
    heartbeats: (workspaceId: string, opt?: Signal) => get("/v1/nexus/heartbeats", S.Heartbeats, { workspaceId, maxAgeSeconds: 300 }, opt),
    hermesSessions: (workspaceId: string, opt?: Signal) => get("/v1/hermes/sessions", S.HermesSessions, ws(workspaceId), opt),
    eventSnapshot: (workspaceId: string, opt?: Signal) =>
      http.request<string>({ path: "/v1/events/stream", query: { workspaceId, once: true }, text: true, signal: opt?.signal }),

    // AI Optimizer
    modelReadiness: (workspaceId: string, opt?: Signal) => get("/v1/model-gateway/readiness", S.ModelReadiness, ws(workspaceId), opt),
    routingDashboard: (workspaceId: string, opt?: Signal) => get("/v1/agent-manager/dashboard", S.RoutingDashboard, ws(workspaceId), opt),
    providersHealth: (opt?: Signal) => get("/v1/agent-manager/providers/health", S.ProvidersHealth, undefined, opt),

    // System health and integrity
    integrations: (opt?: Signal) => get("/v1/integrations/health", S.IntegrationsHealth, undefined, opt),
    integrity: (workspaceId: string, opt?: Signal) => get("/v1/integrity/dashboard", S.IntegrityDashboard, ws(workspaceId), opt),
    platformCapabilities: (workspaceId: string, opt?: Signal) => get("/v1/integrity/capabilities", S.PlatformCapabilities, ws(workspaceId), opt),
    securityPosture: (workspaceId: string, opt?: Signal) => get("/v1/sentinel/security-posture", S.SecurityPosture, ws(workspaceId), opt),

    // Finance
    pnl: (workspaceId: string, opt?: Signal) => get("/v1/commerce/pnl", S.PnlResponse, ws(workspaceId), opt),
    weeklyReview: (workspaceId: string, opt?: Signal) => get("/v1/wealth/weekly-review", S.WeeklyReview, ws(workspaceId), opt),

    // Memory
    memory: (workspaceId: string, opt?: Signal) => get("/v1/memory", S.MemoryList, ws(workspaceId), opt),
    memoryConflicts: (workspaceId: string, opt?: Signal) => get("/v1/memory/conflicts", S.MemoryConflicts, ws(workspaceId), opt),
    memoryExplain: (workspaceId: string, query: string) => post("/v1/memory/explain", S.MemoryExplain, { workspaceId, query }),
    memoryCorrect: (input: {
      workspaceId: string; memoryId: string; correctedContent: string;
      correctionScope: "temporary_task" | "reusable_preference" | "project_rule" | "permanent_memory";
    }) => post("/v1/memory/correct", S.MemoryCorrection, input),
    memoryForget: (workspaceId: string, memoryId: string) => post("/v1/memory/forget", S.MemoryForgotten, { workspaceId, memoryId }),
    goals: (workspaceId: string, opt?: Signal) => get("/v1/intelligence/goals", S.Goals, ws(workspaceId), opt),
    ideas: (workspaceId: string, opt?: Signal) => get("/v1/wealth/ideas", S.Ideas, ws(workspaceId), opt),

    // Inbox and search
    inbox: (workspaceId: string, unreadOnly: boolean, opt?: Signal) => get("/v1/inbox", S.Inbox, { workspaceId, unreadOnly }, opt),
    search: (workspaceId: string, query: string, opt?: Signal) => post("/v1/search/global", S.SearchResults, { workspaceId, query }, opt),

    // Revenue, products, KDP
    revenueOverview: (workspaceId: string, opt?: Signal) => get("/v1/revenue/overview", S.RevenueOverview, ws(workspaceId), opt),
    business: (workspaceId: string, businessId: string, opt?: Signal) =>
      get("/v1/revenue/businesses/detail", S.BusinessDetail, { workspaceId, businessId }, opt),
    financeReport: (workspaceId: string, basis: "actual" | "forecast", businessId?: string, opt?: Signal) =>
      get("/v1/revenue/finance/report", S.FinanceReport, { workspaceId, basis, businessId }, opt),
    venturesStatus: (workspaceId: string, opt?: Signal) => get("/v1/ventures/status", S.VenturesStatus, ws(workspaceId), opt),
    venturesPilots: (workspaceId: string, opt?: Signal) => get("/v1/ventures/pilots", S.VenturesPilots, ws(workspaceId), opt),
    offers: (workspaceId: string, opt?: Signal) => get("/v1/revenue/offers", S.Offers, ws(workspaceId), opt),
    opportunities: (workspaceId: string, opt?: Signal) => get("/v1/revenue/opportunities", S.Opportunities, ws(workspaceId), opt),
    kdpProjects: (workspaceId: string, opt?: Signal) => get("/v1/revenue/kdp/projects", S.KdpProjects, ws(workspaceId), opt),
    kdpPackages: (workspaceId: string, opt?: Signal) => get("/v1/revenue/kdp/packages", S.KdpPackages, ws(workspaceId), opt),
    products: (workspaceId: string, opt?: Signal) => get("/v1/revenue/products", S.Products, ws(workspaceId), opt),

    // Quant (paper only)
    quantStatus: (workspaceId: string, opt?: Signal) => get("/v1/quant/status", S.QuantStatus, ws(workspaceId), opt),
    quantStrategies: (workspaceId: string, opt?: Signal) => get("/v1/quant/strategies", S.QuantStrategies, ws(workspaceId), opt),
    quantBots: (workspaceId: string, opt?: Signal) => get("/v1/quant/bots", S.QuantBots, ws(workspaceId), opt),
    quantOrders: (workspaceId: string, opt?: Signal) => get("/v1/quant/orders", S.QuantOrders, ws(workspaceId), opt),
    quantExperiments: (workspaceId: string, opt?: Signal) => get("/v1/quant/experiments", S.QuantExperiments, ws(workspaceId), opt),
    quantEmergency: (workspaceId: string, action: "pause" | "kill" | "resume", reason: string) =>
      post(`/v1/quant/emergency/${action}`, S.QuantEmergency, { workspaceId, scope: "global", scopeId: "*", reason, actorKind: "owner" }),

    // Growth, acquisition, GHL, YouTube
    growthStatus: (workspaceId: string, opt?: Signal) => get("/v1/growth/status", S.GrowthStatus, ws(workspaceId), opt),
    growthPilots: (workspaceId: string, opt?: Signal) => get("/v1/growth/pilots", S.GrowthPilots, ws(workspaceId), opt),
    acquisitionDashboard: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/dashboard", S.AcquisitionDashboard, ws(workspaceId), opt),
    prospects: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/prospects", S.Prospects, ws(workspaceId), opt),
    ghlCapabilities: (opt?: Signal) => get("/v1/ghl/capabilities", S.GhlCapabilities, undefined, opt),
    creativeTaste: (workspaceId: string, opt?: Signal) => get("/v1/learning/creative-taste/profile", S.CreativeTaste, ws(workspaceId), opt),
    youtubePlans: (workspaceId: string, opt?: Signal) => get("/v1/youtube/plans", S.YoutubePlans, ws(workspaceId), opt),

    // Skills and automation
    skillDashboard: (workspaceId: string, opt?: Signal) => get("/v1/skill-factory/dashboard", S.SkillDashboard, ws(workspaceId), opt),
    skillTemplates: (opt?: Signal) => get("/v1/skill-factory/templates", S.SkillTemplates, undefined, opt),
    workflowCatalog: (opt?: Signal) => get("/v1/workflows/catalog", S.WorkflowCatalog, undefined, opt),
    scheduleCatalog: (opt?: Signal) => get("/v1/schedules/catalog", S.ScheduleCatalog, undefined, opt),
    teachSkill: (workspaceId: string, ownerRequest: string, department: string) =>
      post("/v1/skill-factory/auto-build", S.SkillAutoBuild, { workspaceId, ownerRequest, department }),
    captureIdea: (input: { workspaceId: string; title: string; description: string; businessArea: string; sourceChannel: "tri_voice" | "tri_text" }) =>
      post("/v1/wealth/ideas", S.IdeaCreated, input),
    skillsEmergencyPause: (workspaceId: string, reason: string) =>
      post("/v1/skill-factory/emergency/pause", S.SkillsEmergencyPaused, { workspaceId, scope: "workspace", reason }),

    // Department readings (read-only), pinned 2026-12-22 from the TRIAPP handlers
    apifyActors: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/apify/actors", S.ApifyActors, ws(workspaceId), opt),
    markets: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/markets", S.Markets, ws(workspaceId), opt),
    unitEconomics: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/unit-economics", S.UnitEconomics, ws(workspaceId), opt),
    pilotReport: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/pilot/report", S.PilotReport, ws(workspaceId), opt),
    portfolio: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/portfolio", S.Portfolio, ws(workspaceId), opt),
    growthUpstreams: (workspaceId: string, opt?: Signal) => get("/v1/growth/upstreams", S.GrowthUpstreams, ws(workspaceId), opt),
    forecastVsActual: (workspaceId: string, opt?: Signal) => get("/v1/revenue/finance/forecast-vs-actual", S.ForecastVsActual, ws(workspaceId), opt),
    wealthCenter: (workspaceId: string, opt?: Signal) => get("/v1/wealth/center", S.WealthCenter, ws(workspaceId), opt),
    wealthReadiness: (workspaceId: string, opt?: Signal) => get("/v1/wealth/readiness", S.WealthReadiness, ws(workspaceId), opt),
    wealthVentures: (workspaceId: string, opt?: Signal) => get("/v1/wealth/ventures", S.WealthVentures, ws(workspaceId), opt),
    artCollections: (workspaceId: string, opt?: Signal) => get("/v1/wealth/art/collections", S.ArtCollections, ws(workspaceId), opt),
    playbooks: (workspaceId: string, opt?: Signal) => get("/v1/wealth/playbooks", S.Playbooks, ws(workspaceId), opt),
    businessTypes: (workspaceId: string, opt?: Signal) => get("/v1/revenue/business-types", S.BusinessTypes, ws(workspaceId), opt),
    businesses: (workspaceId: string, opt?: Signal) => get("/v1/revenue/businesses", S.Businesses, ws(workspaceId), opt),
    marketplaces: (workspaceId: string, opt?: Signal) => get("/v1/revenue/marketplaces", S.Marketplaces, ws(workspaceId), opt),
    pilotCatalogue: (workspaceId: string, opt?: Signal) => get("/v1/revenue/pilot-catalogue", S.PilotCatalogue, ws(workspaceId), opt),
    agenticCatalog: (workspaceId: string, opt?: Signal) => get("/v1/agentic-commerce/catalog", S.AgenticCatalog, ws(workspaceId), opt),
    ventureUpstreams: (workspaceId: string, opt?: Signal) => get("/v1/ventures/upstreams", S.VentureUpstreams, ws(workspaceId), opt),
    ventureServices: (workspaceId: string, opt?: Signal) => get("/v1/ventures/services", S.VentureServices, ws(workspaceId), opt),
    ventureSchedules: (workspaceId: string, opt?: Signal) => get("/v1/ventures/schedules", S.VentureSchedules, ws(workspaceId), opt),
    licenseDecisions: (workspaceId: string, opt?: Signal) => get("/v1/ventures/license-decisions", S.LicenseDecisions, ws(workspaceId), opt),
    commissioning: (workspaceId: string, opt?: Signal) => get("/v1/ventures/commissioning", S.Commissioning, ws(workspaceId), opt),
    quantRiskPolicy: (workspaceId: string, opt?: Signal) => get("/v1/quant/risk-policy", S.QuantRiskPolicy, ws(workspaceId), opt),
    quantUpstream: (workspaceId: string, opt?: Signal) => get("/v1/quant/upstream", S.QuantUpstream, ws(workspaceId), opt),
    quantBrokers: (workspaceId: string, opt?: Signal) => get("/v1/quant/brokers", S.QuantBrokers, ws(workspaceId), opt),
    quantDesk: (workspaceId: string, opt?: Signal) => get("/v1/quant/desk", S.QuantDesk, ws(workspaceId), opt),
    quantDivision: (workspaceId: string, opt?: Signal) => get("/v1/quant/division", S.QuantDivision, ws(workspaceId), opt),
    recoverableSessions: (workspaceId: string, opt?: Signal) => get("/v1/hermes/sessions/recoverable", S.RecoverableSessions, ws(workspaceId), opt),
    integrityJourneys: (workspaceId: string, opt?: Signal) => get("/v1/integrity/journeys", S.IntegrityJourneys, ws(workspaceId), opt),
    releaseGate: (workspaceId: string, opt?: Signal) => get("/v1/integrity/release-gate", S.ReleaseGate, ws(workspaceId), opt),
    prospectDetail: (workspaceId: string, prospectId: string, opt?: Signal) => get("/v1/acquisition/prospects/detail", S.ProspectDetail, { workspaceId, prospectId }, opt),
    acquisitionRoles: (workspaceId: string, opt?: Signal) => get("/v1/acquisition/roles", S.AcquisitionRoles, ws(workspaceId), opt),
    showroomCatalog: (workspaceId: string, opt?: Signal) => get("/v1/showroom/catalog", S.ShowroomCatalog, ws(workspaceId), opt),
    learningRecords: (workspaceId: string, opt?: Signal) => get("/v1/learning/records", S.LearningRecords, ws(workspaceId), opt),

    // Phone frontend-completion routes (BT-01..BT-21 server slice), pinned 2026-12-22.
    // Reads answer with the server's fail-closed honesty where a provider is uncommissioned;
    // signed-download/upload replies carry tokens only, never file bytes.
    pauseState: (workspaceId: string, opt?: Signal) => get("/v1/controls/pause-state", S.PauseState, ws(workspaceId), opt),
    studioProjects: (workspaceId: string, opt?: Signal) => get("/v1/studio/projects", S.StudioProjects, ws(workspaceId), opt),
    studioAssets: (workspaceId: string, opt?: Signal) => get("/v1/studio/assets", S.StudioAssets, ws(workspaceId), opt),
    studioEvaluations: (workspaceId: string, opt?: Signal) => get("/v1/studio/evaluations", S.StudioEvaluations, ws(workspaceId), opt),
    studioAssetSignedDownload: (workspaceId: string, assetId: string) =>
      post("/v1/studio/assets/signed-download", S.StudioAssetSignedDownload, { workspaceId, assetId }),
    kdpPackageSignedDownload: (workspaceId: string, projectId: string, fileRole?: string) =>
      post("/v1/revenue/kdp/packages/signed-download", S.KdpPackageSignedDownload,
        { workspaceId, projectId, ...(fileRole ? { fileRole } : {}) }),
    updateKdpChecklist: (input: { workspaceId: string; projectId: string; step: string; done: boolean }) =>
      post("/v1/revenue/kdp/checklist", S.KdpChecklist, input),
    ghlSyncRecords: (workspaceId: string, opt?: Signal) => get("/v1/ghl/sync-records", S.GhlSyncRecords, ws(workspaceId), opt),
    commerceOrders: (workspaceId: string, opt?: Signal) => get("/v1/commerce/orders", S.CommerceOrders, ws(workspaceId), opt),
    marketingCampaigns: (workspaceId: string, opt?: Signal) => get("/v1/marketing/campaigns", S.MarketingCampaigns, ws(workspaceId), opt),
    marketingBrands: (workspaceId: string, opt?: Signal) => get("/v1/marketing/brands", S.MarketingBrands, ws(workspaceId), opt),
    youtubeShorts: (workspaceId: string, opt?: Signal) => get("/v1/youtube/shorts", S.YoutubeShorts, ws(workspaceId), opt),
    youtubeStatus: (workspaceId: string, opt?: Signal) => get("/v1/youtube/status", S.YoutubeStatus, ws(workspaceId), opt),
    commerceCustomers: (workspaceId: string, opt?: Signal) => get("/v1/commerce/customers", S.CommerceCustomers, ws(workspaceId), opt),
    commerceFunnels: (workspaceId: string, opt?: Signal) => get("/v1/commerce/funnels", S.CommerceFunnels, ws(workspaceId), opt),
    storefront: (workspaceId: string, opt?: Signal) => get("/v1/revenue/products/storefront", S.Storefront, ws(workspaceId), opt),
    calendarEvents: (workspaceId: string, opt?: Signal) => get("/v1/calendar/events", S.CalendarEvents, ws(workspaceId), opt),
    createCalendarEvent: (input: {
      workspaceId: string; title: string; startsAt: string; endsAt?: string; timezone?: string;
      reminderMinutesBefore?: number; idempotencyKey?: string;
    }) => {
      const { idempotencyKey, ...body } = input;
      return post("/v1/calendar/events", S.CalendarEventCreated, body, keyed({ idempotencyKey }));
    },
    apexThreads: (workspaceId: string, opt?: Signal) => get("/v1/apex/threads", S.ApexThreads, ws(workspaceId), opt),
    createApexThread: (workspaceId: string, title: string) =>
      post("/v1/apex/threads", S.ApexThreadCreated, { workspaceId, title }),
    apexThreadDetail: (workspaceId: string, threadId: string, opt?: Signal) =>
      get("/v1/apex/threads/detail", S.ApexThreadDetail, { workspaceId, threadId }, opt),
    appendApexThreadMessage: (workspaceId: string, threadId: string, content: string) =>
      post("/v1/apex/threads/messages", S.ApexThreadMessageCreated, { workspaceId, threadId, content }),
    deleteApexThread: (workspaceId: string, threadId: string) =>
      del("/v1/apex/threads", S.ApexThreadDeleted, { workspaceId, threadId }),
    createSignedUpload: (input: {
      workspaceId: string; filename: string; mimeType: string; byteSize: number; sha256: string; purpose: string;
    }) => post("/v1/uploads/signed", S.UploadSigned, input),
    completeUpload: (input: { workspaceId: string; intentId: string; token: string; sha256: string }) =>
      post("/v1/uploads/complete", S.UploadComplete, input),
    personalConnectors: (workspaceId: string, opt?: Signal) => get("/v1/personal/connectors", S.PersonalConnectors, ws(workspaceId), opt),
    pushStatus: (opt?: Signal) => get("/v1/devices/push-status", S.PushStatus, undefined, opt),
  };
}

export type Api = ReturnType<typeof createApi>;
