import type { Api } from "../api";
import { TriError } from "../errors";
import type { Language } from "../i18n";
import * as F from "./fixtures";

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 140));

const read = <T>(value: T | (() => T)) => async (..._args: unknown[]): Promise<T> => {
  await pause();
  return typeof value === "function" ? (value as () => T)() : value;
};

/** Anything that would change state on a real server is refused, so the demo can never look like it acted. */
const blocked = async (..._args: unknown[]): Promise<never> => {
  await pause();
  throw new TriError({ kind: "demo", message: "Demo mode: nothing was sent" });
};

/** The calls a demo answers from synthetic data. Every other call is refused; the demo test holds both lists. */
export const DEMO_ANSWERED_WRITES = ["command", "advise", "voiceStart", "voiceUtterance", "voiceInterrupt", "voiceCancel", "voiceNegotiate", "memoryExplain", "search"] as const;

/**
 * The same interface as the real client, answered from labelled synthetic data. Used only when the build has no
 * server address. It makes no network request at all.
 */
export function createDemoApi(language: () => Language): Api {
  const reply = (workspaceId: string) => {
    const lang = language();
    return {
      intent: "DEMO_MODE", language: lang, workspaceId, executedDeterministically: false,
      missionId: null, threadId: null,
      summary: lang === "es"
        ? "Esto es una demostración: no hay ningún servidor TRI conectado, así que APEX no puede responder ni ejecutar nada. Lo que ves en la app son datos sintéticos."
        : "This is a demonstration: no TRI server is connected, so APEX cannot answer or carry anything out. What you see in the app is synthetic data.",
    };
  };
  const voice = (workspaceId: string) => ({
    sessionId: "demo-voice", workspaceId, language: language(), audioState: "idle" as const, operationState: "idle" as const,
    activeOperationId: null, turnCount: 0,
  });

  return {
    healthLive: read(F.healthLive),
    healthReady: read(F.healthReady),
    login: blocked, refresh: blocked, logout: blocked,
    session: read({ userId: "demo-owner", issuedAt: 0, expiresAt: 0, expiresInSeconds: 0 }),
    pushTokens: read(F.pushTokens),
    registerPushToken: blocked,
    workspaces: read(F.workspaces),
    createWorkspace: blocked,
    briefing: async (_workspaceId, lang) => { await pause(); return F.briefing[lang]; },
    decisions: read(F.decisions),
    command: async (workspaceId) => { await pause(); return { result: reply(workspaceId) }; },
    advise: async (workspaceId) => { await pause(); return { result: reply(workspaceId) }; },
    voiceStart: async (workspaceId) => { await pause(); return { session: voice(workspaceId) }; },
    voiceUtterance: async () => { await pause(); return { session: voice(F.WS), commandResult: reply(F.WS) }; },
    voiceInterrupt: async () => ({ session: voice(F.WS) }),
    voiceCancel: async () => ({ session: voice(F.WS) }),
    voiceNegotiate: async () => ({ negotiation: { selectedMode: "push_to_talk" as const, degraded: true, degradationReason: "demo_mode" } }),
    approvals: async (_workspaceId, status) => {
      await pause();
      return { approvals: status ? F.approvalsAll.filter((a) => a.status === status) : F.approvalsAll };
    },
    decideApproval: blocked,
    emergencyWorkspace: blocked,
    emergencyState: read(F.emergencyState),
    missions: read(F.missions),
    missionDetail: read(F.missionDetail),
    auditLogs: read(F.auditLogs),
    agents: read(F.agents),
    agentReadiness: read(F.agentReadiness),
    teams: read(F.teams),
    heartbeats: read(F.heartbeats),
    hermesSessions: read(F.hermesSessions),
    eventSnapshot: read(F.eventSnapshot),
    modelReadiness: read(F.modelReadiness),
    routingDashboard: read(F.routingDashboard),
    providersHealth: read(F.providersHealth),
    integrations: read(F.integrations),
    integrity: read(F.integrity),
    platformCapabilities: read(F.platformCapabilities),
    securityPosture: read(F.securityPosture),
    pnl: read(F.pnl),
    weeklyReview: read(F.weeklyReview),
    memory: read(F.memory),
    memoryConflicts: read(F.memoryConflicts),
    memoryExplain: async (_workspaceId, query) => { await pause(); return F.memoryExplain(query); },
    memoryCorrect: blocked,
    memoryForget: blocked,
    goals: read(F.goals),
    ideas: read(F.ideas),
    inbox: read(F.inbox),
    search: read(F.search),
    revenueOverview: read(F.revenueOverview),
    business: async (_workspaceId: string, businessId: string) => { await pause(); return F.business(businessId); },
    financeReport: async (_workspaceId: string, basis: "actual" | "forecast") => { await pause(); return F.financeReport(basis); },
    venturesStatus: read(F.venturesStatus),
    venturesPilots: read(F.venturesPilots),
    offers: read(F.offers),
    opportunities: read(F.opportunities),
    kdpProjects: read(F.kdpProjects),
    kdpPackages: read(F.kdpPackages),
    products: read(F.products),
    quantStatus: read(F.quantStatus),
    quantStrategies: read(F.quantStrategies),
    quantBots: read(F.quantBots),
    quantOrders: read(F.quantOrders),
    quantExperiments: read(F.quantExperiments),
    quantEmergency: blocked,
    growthStatus: read(F.growthStatus),
    growthPilots: read(F.growthPilots),
    acquisitionDashboard: read(F.acquisitionDashboard),
    prospects: read(F.prospects),
    ghlCapabilities: read(F.ghlCapabilities),
    creativeTaste: read(F.creativeTaste),
    youtubePlans: read(F.youtubePlans),
    skillDashboard: read(F.skillDashboard),
    skillTemplates: read(F.skillTemplates),
    workflowCatalog: read(F.workflowCatalog),
    scheduleCatalog: read(F.scheduleCatalog),
    teachSkill: blocked,
    captureIdea: blocked,
    skillsEmergencyPause: blocked,
    prospectDetail: async (_workspaceId: string, prospectId: string) => { await pause(); return F.prospectDetail(prospectId); },
    acquisitionRoles: read(F.acquisitionRoles),
    showroomCatalog: read(F.showroomCatalog),
    learningRecords: read(F.learningRecords),
    apifyActors: read(F.apifyActors),
    markets: read(F.markets),
    unitEconomics: read(F.unitEconomics),
    pilotReport: read(F.pilotReport),
    portfolio: read(F.portfolio),
    growthUpstreams: read(F.growthUpstreams),
    forecastVsActual: read(F.forecastVsActual),
    wealthCenter: read(F.wealthCenter),
    wealthReadiness: read(F.wealthReadiness),
    wealthVentures: read(F.wealthVentures),
    artCollections: read(F.artCollections),
    playbooks: read(F.playbooks),
    businessTypes: read(F.businessTypes),
    businesses: read(F.businesses),
    marketplaces: read(F.marketplaces),
    pilotCatalogue: read(F.pilotCatalogue),
    agenticCatalog: read(F.agenticCatalog),
    ventureUpstreams: read(F.ventureUpstreams),
    ventureServices: read(F.ventureServices),
    ventureSchedules: read(F.ventureSchedules),
    licenseDecisions: read(F.licenseDecisions),
    commissioning: read(F.commissioning),
    quantRiskPolicy: read(F.quantRiskPolicy),
    quantUpstream: read(F.quantUpstream),
    quantBrokers: read(F.quantBrokers),
    quantDesk: read(F.quantDesk),
    quantDivision: read(F.quantDivision),
    recoverableSessions: read(F.recoverableSessions),
    integrityJourneys: read(F.integrityJourneys),
    releaseGate: read(F.releaseGate),
    // Phone routes: reads answered from labelled synthetic data, every write refused.
    pauseState: read(F.pauseState),
    studioProjects: read(F.studioProjects),
    studioAssets: read(F.studioAssets),
    studioEvaluations: read(F.studioEvaluations),
    studioAssetSignedDownload: blocked,
    kdpPackageSignedDownload: blocked,
    updateKdpChecklist: blocked,
    ghlSyncRecords: read(F.ghlSyncRecords),
    commerceOrders: read(F.commerceOrders),
    marketingCampaigns: read(F.marketingCampaigns),
    marketingBrands: read(F.marketingBrands),
    youtubeShorts: read(F.youtubeShorts),
    youtubeStatus: read(F.youtubeStatus),
    commerceCustomers: read(F.commerceCustomers),
    commerceFunnels: read(F.commerceFunnels),
    storefront: read(F.storefront),
    calendarEvents: read(F.calendarEvents),
    createCalendarEvent: blocked,
    apexThreads: read(F.apexThreads),
    createApexThread: blocked,
    apexThreadDetail: read(F.apexThreadDetail),
    appendApexThreadMessage: blocked,
    deleteApexThread: blocked,
    createSignedUpload: blocked,
    completeUpload: blocked,
    personalConnectors: read(F.personalConnectors),
    pushStatus: read(F.pushStatus),
  };
}
