"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DesignShowroomStudio } from "./DesignShowroomStudio";
import { RevenueQuantWorkspace } from "./RevenueQuantWorkspace";
import {
  autoBuildSkillFromRequest,
  captureOwnerIdea,
  emergencyPauseWorkspaceSkills,
  explainWorkspaceKnowledge,
  fetchAcquisitionDashboard,
  fetchAcquisitionProspects,
  fetchAgenticCommerceCatalog,
  fetchApexBriefing,
  fetchAutonomousScheduleCatalog,
  fetchCapabilitySnapshot,
  fetchCommercialReadiness,
  fetchCorrelatedIncidents,
  fetchDisasterRecoveryStatus,
  fetchExecutionTraces,
  fetchGhlCapabilityMatrix,
  fetchIntegrationsHealth,
  fetchIntegrityDashboard,
  fetchPlatformCapabilityRegistry,
  fetchRealtimeEventStreamSnapshot,
  fetchRenderReadiness,
  fetchRevenueOffers,
  fetchRoutingDashboard,
  fetchSecurityPosture,
  fetchSevenDayPilotReport,
  fetchSkillFactoryDashboard,
  fetchSkillTemplates,
  fetchTraceIntelligenceAnalysis,
  fetchUniversalInbox,
  fetchWealthCenterReport,
  fetchWeeklyExecutiveReview,
  fetchWorkflowCatalog,
  fetchWorkspaces,
  loginOwner,
  refreshOwnerSession,
  logoutOwner,
  saveOwnerSession,
  loadOwnerSession,
  clearOwnerSession,
  settlePanels,
  probeBackendHealth,
  runDueSkillSchedules,
  runGovernedProtocolCheck,
  sendJarvisCommand,
  triggerSyntheticProbes,
  type AcquisitionDashboardApiResponse,
  type ApexBriefingApiResponse,
  type AutoBuildSkillApiResponse,
  type AutomationTemplateApiResponse,
  type CapabilitySnapshotResponse,
  type IntegrationsHealthApiResponse,
  type IntegrityDashboardResponse,
  type JarvisCommandApiResponse,
  type LiveBackendProbe,
  type NativeWorkflowCatalogApiResponse,
  type ProtocolExecutionApiResponse,
  type RenderReadinessApiResponse,
  type RevenueOffersApiResponse,
  type RoutingDashboardResponse,
  type SkillFactoryDashboardApiResponse,
  type WorkspaceListResponse,
} from "../lib/api-client";

type Destination = "HOME" | "APEX" | "WORKSPACES" | "STUDIO" | "CONTROL" | "REVENUE" | "QUANT";

const DESTINATIONS: readonly Destination[] = [
  "HOME",
  "APEX",
  "WORKSPACES",
  "STUDIO",
  "CONTROL",
  "REVENUE",
  "QUANT",
];

const API_BASE_URL = process.env.NEXT_PUBLIC_TRIAPP_API_URL ?? "http://127.0.0.1:3001";

export function OwnerConsole() {
  const [active, setActive] = useState<Destination>("HOME");
  const [probe, setProbe] = useState<LiveBackendProbe>({
    live: null,
    ready: null,
    error: null,
  });
  const [loading, setLoading] = useState(false);

  // Ephemeral in-memory session state (never persisted to localStorage)
  const [bearerToken, setBearerToken] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  useEffect(() => {
    const existing = loadOwnerSession();
    if (existing) { setBearerToken(existing.token); setSessionExpiresAt(existing.expiresAtEpochMs); }
  }, []);
  const handleOwnerLogin = async () => {
    setLoginError(null);
    try {
      const res = await loginOwner(API_BASE_URL, ownerEmail.trim(), ownerPassword);
      const expiresAtEpochMs = Date.now() + res.expiresInSeconds * 1000;
      saveOwnerSession({ token: res.token, expiresAtEpochMs, userId: res.userId });
      setBearerToken(res.token); setSessionExpiresAt(expiresAtEpochMs); setOwnerPassword("");
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Login failed (fail-closed).");
    }
  };
  const handleOwnerLogout = () => {
    // C-021: revoke server-side too (jti + push tokens + cookie), then wipe local.
    const token = bearerToken;
    clearOwnerSession(); setBearerToken(""); setSessionExpiresAt(null); setOwnerPassword("");
    if (token) void logoutOwner(API_BASE_URL, token).catch(() => undefined);
  };
  const handleOwnerRefresh = async () => {
    // C-021 visible refresh: rotation revokes the previous token server-side.
    try {
      const res = await refreshOwnerSession(API_BASE_URL, bearerToken);
      const expiresAtEpochMs = Date.now() + res.expiresInSeconds * 1000;
      saveOwnerSession({ token: res.token, expiresAtEpochMs, userId: res.userId });
      setBearerToken(res.token); setSessionExpiresAt(expiresAtEpochMs);
    } catch (err) {
      clearOwnerSession(); setBearerToken(""); setSessionExpiresAt(null);
      setActionError(err instanceof Error ? err.message : "Session refresh failed; log in again.");
      setActive("APEX");
    }
  };
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaces, setWorkspaces] = useState<WorkspaceListResponse["workspaces"]>([]);
  const [capabilities, setCapabilities] = useState<CapabilitySnapshotResponse["capabilities"] | null>(
    null,
  );
  const [routingDashboard, setRoutingDashboard] = useState<
    RoutingDashboardResponse["dashboard"] | null
  >(null);
  const [integrityDashboard, setIntegrityDashboard] = useState<
    IntegrityDashboardResponse["dashboard"] | null
  >(null);
  const [apexBriefing, setApexBriefing] = useState<ApexBriefingApiResponse["briefing"] | null>(
    null,
  );
  const [integrationsHealth, setIntegrationsHealth] = useState<
    IntegrationsHealthApiResponse["integrations"]
  >([]);
  const [revenueOffers, setRevenueOffers] = useState<RevenueOffersApiResponse["offers"]>([]);
  const [protocolEnvelope, setProtocolEnvelope] = useState<
    ProtocolExecutionApiResponse["envelope"] | null
  >(null);
  const [skillFactoryDash, setSkillFactoryDash] = useState<
    SkillFactoryDashboardApiResponse["dashboard"] | null
  >(null);
  const [skillTemplates, setSkillTemplates] = useState<
    AutomationTemplateApiResponse["templates"]
  >([]);
  const [platformCaps, setPlatformCaps] = useState<
    Array<{ capabilityId: string; lifecycle: string; blocker: string | null }>
  >([]);
  const [scheduleCount, setScheduleCount] = useState<number | null>(null);
  const [ghlCapCount, setGhlCapCount] = useState<number | null>(null);
  const [knowledgeSummary, setKnowledgeSummary] = useState<string | null>(null);
  const [sseSnapshotOk, setSseSnapshotOk] = useState<boolean | null>(null);
  const [pauseStatus, setPauseStatus] = useState<string | null>(null);
  const [autoBuildInput, setAutoBuildInput] = useState("");
  const [autoBuildResult, setAutoBuildResult] = useState<AutoBuildSkillApiResponse["built"] | null>(
    null,
  );
  const [scheduleRunStatus, setScheduleRunStatus] = useState<string | null>(null);
  const [renderReadiness, setRenderReadiness] = useState<RenderReadinessApiResponse | null>(null);
  const [workflowCatalog, setWorkflowCatalog] = useState<NativeWorkflowCatalogApiResponse | null>(
    null,
  );
  const [acquisitionDash, setAcquisitionDash] = useState<
    AcquisitionDashboardApiResponse["dashboard"] | null
  >(null);
  const [pilotReport, setPilotReport] = useState<{
    prospectsResearched: number;
    qualifiedTierA: number;
    verifiedPaidSales: number;
    verifiedRevenueCents: number;
    pilotSucceeded: boolean;
    honestStatus: string;
  } | null>(null);
  const [prospectCount, setProspectCount] = useState<number>(0);
  const [drPosture, setDrPosture] = useState<{
    rpoTargetMinutes: number;
    rtoTargetMinutes: number;
    tracesCount: number;
  } | null>(null);
  const [wealthCenter, setWealthCenter] = useState<{
    operatingStage: string;
    netProfitCents: number;
    nextMilestone: string;
    fullyAutonomousReady: boolean;
    unreadInboxCount: number;
  } | null>(null);
  const [weeklyReview, setWeeklyReview] = useState<{
    nextMilestone: string;
    recommendedPriorityActions: string[];
  } | null>(null);
  const [quickIdeaTitle, setQuickIdeaTitle] = useState("");
  const [quickIdeaStatus, setQuickIdeaStatus] = useState<string | null>(null);
  const [autonomousOsPulse, setAutonomousOsPulse] = useState<{
    skillCandidates: number;
    repeatedErrors: number;
    agenticOffers: number;
    confirmedIncidents: number;
    blockedSecurityEvents: number;
  } | null>(null);
  const [commandInput, setCommandInput] = useState("");
  const [commandResponse, setCommandResponse] = useState<JarvisCommandApiResponse["result"] | null>(
    null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  // C-012: in-flight guard — double click can never duplicate a mutation.
  const inFlight = useRef<Set<string>>(new Set());
  const [busyCount, setBusyCount] = useState(0);
  const runOnce = useCallback(async (name: string, fn: () => Promise<void>) => {
    if (inFlight.current.has(name)) return;
    inFlight.current.add(name); setBusyCount(inFlight.current.size);
    try { await fn(); } finally {
      inFlight.current.delete(name); setBusyCount(inFlight.current.size);
    }
  }, []);
  // C-021: visible expiry + automatic logout when the session lapses.
  useEffect(() => {
    if (!sessionExpiresAt) return;
    const tick = () => {
      if (Date.now() >= sessionExpiresAt) {
        clearOwnerSession(); setBearerToken(""); setSessionExpiresAt(null);
        setActionError("Owner session expired; log in again (fail-closed).");
        setActive("APEX");
      }
    };
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, [sessionExpiresAt]);
  // C-012: switching workspace clears panel data so stale cross-workspace
  // results can never be shown as current.
  const changeWorkspace = useCallback((next: string) => {
    setWorkspaceId(next);
    setCapabilities(null); setRoutingDashboard(null); setIntegrityDashboard(null);
    setApexBriefing(null); setWealthCenter(null); setWeeklyReview(null);
    setProtocolEnvelope(null); setAcquisitionDash(null); setPilotReport(null);
  }, []);

  const refreshHealth = useCallback(async () => {
    setLoading(true);
    const result = await probeBackendHealth(API_BASE_URL);
    setProbe(result);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  const handleLoadSkillTemplates = async () => {
    setActionError(null);
    if (!bearerToken.trim()) {
      setActionError("Owner login is required to load automation templates.");
      return;
    }
    try {
      const res = await fetchSkillTemplates(API_BASE_URL, bearerToken.trim());
      setSkillTemplates(res.templates);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load skill templates");
    }
  };

  const handlePauseWorkspaceSkills = async () => {
    setActionError(null);
    setPauseStatus(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner login and Workspace ID are required for Emergency Pause.");
      return;
    }
    try {
      const res = await emergencyPauseWorkspaceSkills(
        API_BASE_URL,
        workspaceId.trim(),
        "Owner console emergency pause",
        bearerToken.trim(),
      );
      setPauseStatus(`Paused ${res.paused.pausedCount} active skills in workspace ${res.paused.workspaceId}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Emergency pause failed");
    }
  };

  const handleAutoBuildSkill = async () => {
    setActionError(null);
    setAutoBuildResult(null);
    if (!bearerToken.trim() || !workspaceId.trim() || !autoBuildInput.trim()) {
      setActionError("Owner bearer token, Workspace ID, and a process description are required.");
      return;
    }
    try {
      const res = await autoBuildSkillFromRequest(
        API_BASE_URL,
        workspaceId.trim(),
        autoBuildInput.trim(),
        "operations",
        bearerToken.trim(),
      );
      setAutoBuildResult(res.built);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Auto-build skill failed");
    }
  };

  const handleRunDueSchedules = async () => {
    setActionError(null);
    setScheduleRunStatus(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner login and Workspace ID are required to run due schedules.");
      return;
    }
    try {
      const res = await runDueSkillSchedules(API_BASE_URL, workspaceId.trim(), bearerToken.trim());
      setScheduleRunStatus(`Due schedules found: ${res.run.dueFound}; executed: ${res.run.executed}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to run due schedules");
    }
  };

  const handleLoadRenderReadiness = async () => {
    setActionError(null);
    if (!bearerToken.trim()) {
      setActionError("Owner login is required to inspect Render readiness.");
      return;
    }
    const tok = bearerToken.trim(); const ws = workspaceId.trim();
    const { values, errors } = await settlePanels({
      readiness: fetchRenderReadiness(API_BASE_URL, tok),
      catalog: fetchWorkflowCatalog(API_BASE_URL, tok),
      ...(ws ? {
        acquisition: fetchAcquisitionDashboard(API_BASE_URL, ws, tok),
        pilot: fetchSevenDayPilotReport(API_BASE_URL, ws, tok),
        prospects: fetchAcquisitionProspects(API_BASE_URL, ws, tok),
      } : {}),
    });
    if (values.readiness) setRenderReadiness(values.readiness);
    if (values.catalog) setWorkflowCatalog(values.catalog);
    const v = values as Record<string, { dashboard?: never; report?: never; prospects?: unknown[] } | null>;
    if (v.acquisition?.dashboard) setAcquisitionDash(v.acquisition.dashboard);
    if (v.pilot?.report) setPilotReport(v.pilot.report);
    if (v.prospects?.prospects) setProspectCount(v.prospects.prospects.length);
    if (errors.length > 0) setActionError(`Some panels failed to load — ${errors.join("; ")}`);
  };

  const handleLoadWorkspaces = async () => {
    setActionError(null);
    if (!bearerToken.trim()) {
      setActionError("Owner login is required (fail-closed).");
      return;
    }
    try {
      const data = await fetchWorkspaces(API_BASE_URL, bearerToken.trim());
      setWorkspaces(data.workspaces);
      if (data.workspaces[0] && !workspaceId) {
        changeWorkspace(data.workspaces[0].workspace.id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load workspaces");
    }
  };

  const handleLoadCapabilities = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner login and workspaceId are required.");
      return;
    }
    const ws = workspaceId.trim(); const tok = bearerToken.trim();
    // C-012: panels settle independently; one failure never blanks the rest
    // and every failure is surfaced by name (no silent all-or-nothing).
    const { values, errors } = await settlePanels({
      capabilities: fetchCapabilitySnapshot(API_BASE_URL, ws, tok),
      routing: fetchRoutingDashboard(API_BASE_URL, ws, tok),
      integrity: fetchIntegrityDashboard(API_BASE_URL, ws, tok),
      integrations: fetchIntegrationsHealth(API_BASE_URL, tok),
      offers: fetchRevenueOffers(API_BASE_URL, ws, tok),
      skillFactory: fetchSkillFactoryDashboard(API_BASE_URL, ws, tok),
      platformCaps: fetchPlatformCapabilityRegistry(API_BASE_URL, ws, tok),
      schedules: fetchAutonomousScheduleCatalog(API_BASE_URL, tok),
      ghl: fetchGhlCapabilityMatrix(API_BASE_URL, tok),
      dr: fetchDisasterRecoveryStatus(API_BASE_URL, ws, tok),
      traces: fetchExecutionTraces(API_BASE_URL, ws, tok),
      traceIntel: fetchTraceIntelligenceAnalysis(API_BASE_URL, ws, tok),
      agentic: fetchAgenticCommerceCatalog(API_BASE_URL, ws, tok),
      incidents: fetchCorrelatedIncidents(API_BASE_URL, ws, tok),
      security: fetchSecurityPosture(API_BASE_URL, ws, tok),
    });
    if (workspaceId.trim() !== ws) return; // stale workspace response discarded
    if (values.capabilities) setCapabilities(values.capabilities.capabilities);
    if (values.routing) setRoutingDashboard(values.routing.dashboard);
    if (values.integrity) setIntegrityDashboard(values.integrity.dashboard);
    if (values.integrations) setIntegrationsHealth(values.integrations.integrations);
    if (values.offers) setRevenueOffers(values.offers.offers);
    if (values.skillFactory) setSkillFactoryDash(values.skillFactory.dashboard);
    if (values.platformCaps) setPlatformCaps(values.platformCaps.capabilities);
    if (values.schedules) setScheduleCount(values.schedules.totalSchedules);
    if (values.ghl) setGhlCapCount(values.ghl.capabilities.length);
    if (values.dr || values.traces || values.traceIntel) {
      setDrPosture({
        rpoTargetMinutes: values.dr?.drStatus.rpoTargetMinutes ?? 0,
        rtoTargetMinutes: values.dr?.drStatus.rtoTargetMinutes ?? 0,
        tracesCount: values.traces?.traces.length ?? 0,
      });
    }
    if (values.agentic || values.incidents || values.security) {
      setAutonomousOsPulse({
        skillCandidates: values.traceIntel?.analysis.skillFoundryCandidates.length ?? 0,
        repeatedErrors: values.traceIntel?.analysis.repeatedErrors.length ?? 0,
        agenticOffers: values.agentic?.catalog.offers.length ?? 0,
        confirmedIncidents: values.incidents?.incidents.confirmedIncidents.length ?? 0,
        blockedSecurityEvents: values.security?.posture.blockedOrQuarantinedEvents ?? 0,
      });
    }
    if (errors.length > 0) {
      setActionError(`Some panels failed to load — ${errors.join("; ")}`);
    }
  };

  const handleRunSyntheticProbes = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner login and workspaceId are required.");
      return;
    }
    try {
      await triggerSyntheticProbes(API_BASE_URL, workspaceId.trim(), bearerToken.trim());
      const intData = await fetchIntegrityDashboard(
        API_BASE_URL,
        workspaceId.trim(),
        bearerToken.trim(),
      );
      setIntegrityDashboard(intData.dashboard);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to run synthetic probes");
    }
  };

  const handleLoadApexBriefing = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner login and workspaceId are required.");
      return;
    }
    const ws = workspaceId.trim(); const tok = bearerToken.trim();
    const { values, errors } = await settlePanels({
      briefing: fetchApexBriefing(API_BASE_URL, ws, tok, "es"),
      wealth: fetchWealthCenterReport(API_BASE_URL, ws, tok),
      readiness: fetchCommercialReadiness(API_BASE_URL, ws, tok),
      inbox: fetchUniversalInbox(API_BASE_URL, ws, tok, true),
      weekly: fetchWeeklyExecutiveReview(API_BASE_URL, ws, tok),
    });
    if (workspaceId.trim() !== ws) return;
    if (values.briefing) setApexBriefing(values.briefing.briefing);
    if (values.wealth || values.readiness || values.inbox) {
      const nextMs = values.wealth?.report.milestones.find((m) => !m.achieved);
      setWealthCenter({
        operatingStage: values.wealth?.report.operatingStage ?? "unknown",
        netProfitCents: values.wealth?.report.verifiedFinancials.netProfitCents ?? 0,
        nextMilestone: nextMs ? nextMs.label : "All milestones verified",
        fullyAutonomousReady: values.readiness?.readiness.fullyAutonomousReady ?? false,
        unreadInboxCount: values.inbox?.conversations.length ?? 0,
      });
    }
    if (values.weekly) {
      setWeeklyReview({
        nextMilestone: values.weekly.review.nextMilestone,
        recommendedPriorityActions: values.weekly.review.recommendedPriorityActions,
      });
    }
    if (errors.length > 0) setActionError(`Some panels failed to load — ${errors.join("; ")}`);
  };

  const handleQuickCaptureIdea = async () => {
    setActionError(null);
    setQuickIdeaStatus(null);
    if (!bearerToken.trim() || !workspaceId.trim() || !quickIdeaTitle.trim()) {
      setActionError("Owner bearer token, workspaceId, and idea title are required.");
      return;
    }
    try {
      const saved = await captureOwnerIdea(
        API_BASE_URL,
        workspaceId.trim(),
        quickIdeaTitle.trim(),
        `Captured from Trinity HQ Home: ${quickIdeaTitle.trim()}`,
        "executive_portfolio",
        bearerToken.trim(),
      );
      setQuickIdeaStatus(
        saved.duplicateDetected
          ? `Idea captured (duplicate flagged): "${saved.idea.title}"`
          : `Idea captured in Inbox: "${saved.idea.title}"`,
      );
      setQuickIdeaTitle("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to capture idea");
    }
  };

  const handleRunGovernedProtocol = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner login and workspaceId are required.");
      return;
    }
    const ws = workspaceId.trim(); const tok = bearerToken.trim();
    const { values, errors } = await settlePanels({
      protocol: runGovernedProtocolCheck(API_BASE_URL, ws, tok),
      knowledge: explainWorkspaceKnowledge(API_BASE_URL, ws, "verified execution", tok),
      sse: fetchRealtimeEventStreamSnapshot(API_BASE_URL, ws, tok),
    });
    if (values.protocol) setProtocolEnvelope(values.protocol.envelope);
    if (values.knowledge) setKnowledgeSummary(values.knowledge.explanation.explanationSummary);
    if (values.sse) setSseSnapshotOk(values.sse.contentType.includes("text/event-stream"));
    if (errors.length > 0) setActionError(`Some panels failed — ${errors.join("; ")}`);
  };

  const handleSendCommand = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim() || !commandInput.trim()) {
      setActionError("Owner bearer token, workspaceId, and command are required.");
      return;
    }
    try {
      const res = await sendJarvisCommand(
        API_BASE_URL,
        workspaceId.trim(),
        commandInput.trim(),
        bearerToken.trim(),
      );
      setCommandResponse(res.result);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Command failed");
    }
  };

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand-mark">
          <span className="brand-dot" aria-hidden="true" />
          <h1>TRINITY REBIRTH</h1>
          <span className="editorial-accent">APEX OMNI</span>
        </div>
        <div className="workspace-pill" role="status" aria-live="polite">
          {bearerToken.trim() && sessionExpiresAt && sessionExpiresAt > Date.now()
            ? `Session active until ${new Date(sessionExpiresAt).toLocaleTimeString()} · Workspace: ${workspaceId || "unselected"}`
            : "Owner session required (fail-closed)"}
          {bearerToken.trim() ? (
            <>
              <button type="button" className="nav-btn" onClick={() => void runOnce("handleOwnerRefresh", handleOwnerRefresh)}>Refresh session</button>
              <button type="button" className="nav-btn" onClick={handleOwnerLogout}>Log out</button>
            </>
          ) : (
            <button type="button" className="nav-btn" onClick={() => setActive("APEX")}>
              Connect session
            </button>
          )}
        </div>
      </header>

      <nav className="nav" aria-label="Primary destinations">
        {DESTINATIONS.map((dest) => (
          <button
            key={dest}
            type="button"
            className="nav-btn"
            aria-current={active === dest ? "page" : undefined}
            onClick={() => setActive(dest)}
          >
            {dest}
          </button>
        ))}
      </nav>

      <section className="panel" aria-live="polite" aria-label={`${active} panel`}>
        <h2>{active}</h2>
        {actionError && <p className="muted" role="alert">Error: {actionError}</p>}

        {active === "HOME" && (
          <>
            <p className="muted">
              Executive Briefing &amp; Live System Integrity. Zero fabricated metrics: financial and
              mission panels remain locked until an authenticated owner session and verified database
              are connected.
            </p>
            <div className="status-row">
              <div className="status-chip">
                API Liveness: {probe.live ? probe.live.status : "unreachable"}
              </div>
              <div className="status-chip">
                Database Readiness:{" "}
                {probe.ready ? `${probe.ready.status} (${probe.ready.checks.database.status})` : "unreachable"}
              </div>
            </div>
            {probe.error && <p className="muted">Live probe detail: {probe.error}</p>}
            <button
              type="button"
              className="action-btn"
              onClick={() => void refreshHealth()}
              disabled={loading}
            >
              {loading ? "Verifying..." : "Verify Backend Health"}
            </button>
            <button
              type="button"
              className="action-btn"
              disabled={busyCount > 0} onClick={() => void runOnce("handleLoadApexBriefing", handleLoadApexBriefing)}
            >
              Load APEX Briefing (ES)
            </button>
            {apexBriefing && (
              <div className="status-row">
                <div className="status-chip">{apexBriefing.executiveSummary}</div>
                <div className="status-chip">
                  Active Offers: {apexBriefing.commercialPipeline.activeOffers}
                </div>
                <div className="status-chip">
                  Qualified Leads: {apexBriefing.commercialPipeline.qualifiedLeadsCount}
                </div>
              </div>
            )}
            {wealthCenter && (
              <div className="status-row">
                <div className="status-chip">
                  Wealth Stage: {wealthCenter.operatingStage} · Verified Profit: $
                  {(wealthCenter.netProfitCents / 100).toFixed(2)}
                </div>
                <div className="status-chip">Next Milestone: {wealthCenter.nextMilestone}</div>
                <div className="status-chip">
                  Autonomous Ready: {wealthCenter.fullyAutonomousReady ? "YES" : "NO"} · Unread
                  Inbox: {wealthCenter.unreadInboxCount}
                </div>
              </div>
            )}
            {weeklyReview && (
              <div className="status-row">
                {weeklyReview.recommendedPriorityActions.map((act) => (
                  <div key={act} className="status-chip">
                    {act}
                  </div>
                ))}
              </div>
            )}
            <div className="status-row">
              <input
                type="text"
                placeholder="Quick Idea Capture (saved to Idea Inbox with dedup)"
                value={quickIdeaTitle}
                onChange={(e) => setQuickIdeaTitle(e.target.value)}
                aria-label="Quick Idea Title" onKeyDown={(e) => { if (e.key === "Enter") void runOnce("handleQuickCaptureIdea", handleQuickCaptureIdea); }}
              />
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleQuickCaptureIdea", handleQuickCaptureIdea)}
              >
                Capture Idea
              </button>
            </div>
            {quickIdeaStatus && <p className="muted">{quickIdeaStatus}</p>}
          </>
        )}

        {active === "APEX" && (
          <>
            <p className="muted">
              APEX OMNI bilingual command interface (Español / English). Dispatches deterministic
              commands directly to verified backend services and fails closed when an LLM provider
              is uncommissioned.
            </p>
            <div className="status-row">
              {bearerToken ? (
                <>
                  <span className="status-chip" role="status">Owner session active{sessionExpiresAt ? ` until ${new Date(sessionExpiresAt).toLocaleTimeString()} (${Math.max(0, Math.round((sessionExpiresAt - Date.now()) / 60000))} min left)` : ""}</span>
                  <button type="button" className="nav-btn" onClick={() => void runOnce("handleOwnerRefresh", handleOwnerRefresh)}>Refresh session</button>
                  <button type="button" className="nav-btn" onClick={handleOwnerLogout}>Log out</button>
                </>
              ) : (
                <>
                  <form
                    aria-label="Owner login"
                    onSubmit={(e) => { e.preventDefault(); void runOnce("handleOwnerLogin", handleOwnerLogin); }}
                    style={{ display: "contents" }}
                  >
                    <label htmlFor="owner-email">Owner email <input id="owner-email" name="email" type="email" required placeholder="Owner email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} autoComplete="username" aria-describedby={loginError ? "owner-login-error" : undefined} /></label>
                    <label htmlFor="owner-password">Owner password <input id="owner-password" name="password" type="password" required placeholder="Owner password" value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} autoComplete="current-password" aria-describedby={loginError ? "owner-login-error" : undefined} /></label>
                    <button type="submit" className="nav-btn" disabled={busyCount > 0}>Log in</button>
                    {loginError && <span id="owner-login-error" role="alert">{loginError}</span>}
                  </form>
                </>
              )}
              <input
                type="text"
                placeholder="Workspace ID"
                value={workspaceId}
                onChange={(e) => changeWorkspace(e.target.value)}
                aria-label="Workspace ID"
              />
              <input
                type="text"
                placeholder="Command (e.g. Which agents are working?)"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                aria-label="APEX Command" onKeyDown={(e) => { if (e.key === "Enter") void runOnce("handleSendCommand", handleSendCommand); }}
              />
            </div>
            <div className="status-row">
              {[
                "What is our next financial milestone?",
                "Show me the evidence",
                "¿Cuánto hemos ganado?",
                "Pause outbound commercial communications",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="nav-btn"
                  onClick={() => setCommandInput(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="action-btn"
              disabled={busyCount > 0} onClick={() => void runOnce("handleSendCommand", handleSendCommand)}
            >
              Send Command to APEX
            </button>
            {commandResponse && (
              <div className="status-row">
                <div className="status-chip">Intent: {commandResponse.intent}</div>
                <div className="status-chip">Lang: {commandResponse.language.toUpperCase()}</div>
                <p className="muted">{commandResponse.summary}</p>
              </div>
            )}
          </>
        )}

        {active === "WORKSPACES" && (
          <>
            <p className="muted">
              Isolated Workspaces (Personal HQ, Trinity Studio, Trinity Factory, Trinity To Start,
              Trinity Action Lab, Telegram Academy, PETWISE, Atomé Design). LEX Supreme Colombia
              remains strictly isolated.
            </p>
            <button
              type="button"
              className="action-btn"
              disabled={busyCount > 0} onClick={() => void runOnce("handleLoadWorkspaces", handleLoadWorkspaces)}
            >
              Load Workspaces
            </button>
            {workspaces.length > 0 && (
              <div className="status-row">
                {workspaces.map((item) => (
                  <button
                    key={item.workspace.id}
                    type="button"
                    className="status-chip"
                    onClick={() => changeWorkspace(item.workspace.id)}
                  >
                    {item.workspace.name} ({item.role})
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {active === "STUDIO" && (
          <>
            <p className="muted">
              Creative Studio, Universal Skill Factory &amp; SENTINEL Inspection. External media
              providers (OpenAI Images, Direct LTX Video, ElevenLabs; fal.ai forbidden) remain
              disabled until authorized and verified against the USD $5/day prepaid Financial
              Governor.
            </p>
            <div className="status-row">
              <input
                type="text"
                className="session-input"
                placeholder="Teach APEX: describe a process to auto-build a certified skill..."
                aria-label="Skill description to auto-build"
                value={autoBuildInput}
                onChange={(e) => setAutoBuildInput(e.target.value)}
              />
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleAutoBuildSkill", handleAutoBuildSkill)}
              >
                Auto-Build Certified Skill
              </button>
            </div>
            <div className="status-row">
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleLoadSkillTemplates", handleLoadSkillTemplates)}
              >
                Load Automation Templates
              </button>
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleRunDueSchedules", handleRunDueSchedules)}
              >
                Run Due Schedules
              </button>
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handlePauseWorkspaceSkills", handlePauseWorkspaceSkills)}
              >
                Emergency Pause Workspace Skills
              </button>
            </div>
            {autoBuildResult && (
              <div className="status-row">
                <div className="status-chip">
                  Built: {autoBuildResult.skillId}@{autoBuildResult.version} (
                  {autoBuildResult.lifecycleState})
                </div>
                <div className="status-chip">
                  {autoBuildResult.reusedExistingSkillId
                    ? "Deduplicated existing skill"
                    : "Awaiting explicit owner activation"}
                </div>
              </div>
            )}
            {scheduleRunStatus && (
              <div className="status-row">
                <div className="status-chip">{scheduleRunStatus}</div>
              </div>
            )}
            {pauseStatus && (
              <div className="status-row">
                <div className="status-chip">{pauseStatus}</div>
              </div>
            )}
            {skillTemplates.length > 0 && (
              <div className="status-row">
                {skillTemplates.map((tpl) => (
                  <div key={tpl.templateId} className="status-chip">
                    {tpl.name} ({tpl.department})
                  </div>
                ))}
              </div>
            )}
            <div style={{ marginTop: 18 }}>
              <DesignShowroomStudio
                apiBaseUrl={API_BASE_URL}
                workspaceId={workspaceId.trim()}
                bearerToken={bearerToken.trim()}
              />
            </div>
          </>
        )}

        {active === "CONTROL" && (
          <>
            <p className="muted">
              Live Capability Center, Integrity Center (J01–J35), Financial Governor (USD $5/day
              prepaid ceiling), NEXUS worker heartbeats, and Owner Emergency Controls.
            </p>
            <div className="status-row">
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleLoadCapabilities", handleLoadCapabilities)}
              >
                Load Capabilities &amp; Integrity Center
              </button>
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleRunSyntheticProbes", handleRunSyntheticProbes)}
              >
                Run Synthetic Probes ($0)
              </button>
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleRunGovernedProtocol", handleRunGovernedProtocol)}
              >
                Verify 5-Authority Protocol ($0)
              </button>
              <button
                type="button"
                className="action-btn"
                disabled={busyCount > 0} onClick={() => void runOnce("handleLoadRenderReadiness", handleLoadRenderReadiness)}
              >
                Inspect Render Cloud &amp; Workflows
              </button>
            </div>
            {renderReadiness && (
              <div className="status-row">
                <div className="status-chip">
                  Platform: {renderReadiness.platform} ({renderReadiness.blueprintFile})
                </div>
                <div className="status-chip">
                  Legacy External Bridge: {renderReadiness.n8nRuntimeDependency ? "PRESENT" : "REMOVED"}
                </div>
                <div className="status-chip">
                  Render Services: {renderReadiness.services.map((s) => s.name).join(", ")}
                </div>
                {workflowCatalog && (
                  <div className="status-chip">
                    Native Workflows: {workflowCatalog.totalWorkflows}
                  </div>
                )}
              </div>
            )}
            {acquisitionDash && (
              <div className="status-row">
                <div className="status-chip">
                  Acquisition: {acquisitionDash.tierAProspects} Tier A / {acquisitionDash.totalProspects}{" "}
                  total ({acquisitionDash.suppressedProspects} suppressed)
                </div>
                <div className="status-chip">
                  Certified Previews: {acquisitionDash.certifiedPreviews} | CAC:{" "}
                  {acquisitionDash.unitEconomics.cacCents !== null
                    ? `${acquisitionDash.unitEconomics.cacCents}¢`
                    : acquisitionDash.unitEconomics.cacStatus}
                </div>
                <div className="status-chip">
                  Verified Revenue: {acquisitionDash.unitEconomics.verifiedCollectedRevenueCents}¢ | MRR:{" "}
                  {acquisitionDash.unitEconomics.activeMrrCents}¢
                </div>
              </div>
            )}
            {protocolEnvelope && (
              <div className="status-row">
                <div className="status-chip">
                  Protocol v{protocolEnvelope.protocolVersion}: {protocolEnvelope.status}
                </div>
                <div className="status-chip">
                  Authorities: {protocolEnvelope.authoritiesInvolved.join(" → ")}
                </div>
                <div className="status-chip">
                  SENTINEL: {protocolEnvelope.sentinelVerified ? "VERIFIED" : "UNVERIFIED"}
                </div>
                <div className="status-chip">
                  FINANCE: {protocolEnvelope.financeVerified ? "VERIFIED" : "UNVERIFIED"} (
                  {protocolEnvelope.actualCostCents}¢)
                </div>
              </div>
            )}
            {capabilities && (
              <div className="status-row">
                <div className="status-chip">DB: {capabilities.database.status}</div>
                <div className="status-chip">Core Agents: {capabilities.coreAgents.length}</div>
                <div className="status-chip">
                  Skills: {capabilities.skills.certified} certified / {capabilities.skills.experimental} experimental
                </div>
                <div className="status-chip">MCP Servers: {capabilities.mcpServers.length}</div>
              </div>
            )}
            {routingDashboard && (
              <div className="status-row">
                <div className="status-chip">Routing Decisions: {routingDashboard.totalDecisions}</div>
                <div className="status-chip">Free Calls: {routingDashboard.freeModelCalls}</div>
                <div className="status-chip">Paid Calls: {routingDashboard.paidModelCalls}</div>
                <div className="status-chip">
                  Cache Hit Rate: {Math.round(routingDashboard.cacheHitRate * 100)}%
                </div>
                <div className="status-chip">
                  Est. Spend: {routingDashboard.totalEstimatedCostCents}¢
                </div>
              </div>
            )}
            {integrityDashboard && (
              <div className="status-row">
                <div className="status-chip">
                  Release Gate:{" "}
                  {integrityDashboard.releaseGate.approvedForProduction ? "APPROVED" : "BLOCKED"}
                </div>
                <div className="status-chip">
                  Journeys: {integrityDashboard.journeySummary.sandboxVerified} sandbox /{" "}
                  {integrityDashboard.journeySummary.liveVerified} live /{" "}
                  {integrityDashboard.journeySummary.externallyBlocked} externally blocked
                </div>
                <div className="status-chip">
                  Open Repairs: {integrityDashboard.openRepairIncidents}
                </div>
                <div className="status-chip">
                  Evidence Records: {integrityDashboard.recentEvidenceCount}
                </div>
              </div>
            )}
            {integrationsHealth.length > 0 && (
              <div className="status-row">
                {integrationsHealth.map((item) => (
                  <div key={item.id} className="status-chip">
                    {item.id}: {item.healthState}
                  </div>
                ))}
              </div>
            )}
            {revenueOffers.length > 0 && (
              <div className="status-row">
                {revenueOffers.map((o) => (
                  <div key={o.id} className="status-chip">
                    {o.offerCode}: ${(o.activePriceCents / 100).toFixed(2)}
                  </div>
                ))}
              </div>
            )}
            {skillFactoryDash && (
              <div className="status-row">
                <div className="status-chip">
                  Skill Factory: {skillFactoryDash.activeSkills} active /{" "}
                  {skillFactoryDash.certifiedSkills} certified /{" "}
                  {skillFactoryDash.totalSkillPackages} total
                </div>
                <div className="status-chip">
                  Est. Monthly Time Saved: {skillFactoryDash.estimatedMonthlyMinutesSaved} min
                </div>
              </div>
            )}
            {pilotReport && (
              <div className="status-row">
                <div className="status-chip">
                  7-Day Pilot: {pilotReport.honestStatus} ({prospectCount} prospects /{" "}
                  {pilotReport.qualifiedTierA} Tier A / {pilotReport.verifiedPaidSales} verified sales)
                </div>
                <div className="status-chip">
                  Verified Pilot Revenue: ${(pilotReport.verifiedRevenueCents / 100).toFixed(2)}
                </div>
              </div>
            )}
            {(platformCaps.length > 0 || scheduleCount !== null || knowledgeSummary !== null) && (
              <div className="status-row">
                {platformCaps.length > 0 && (
                  <div className="status-chip">
                    Platform Capabilities: {platformCaps.length} tracked (
                    {platformCaps.filter((c) => c.lifecycle === "LIVE_VERIFIED").length} live /{" "}
                    {platformCaps.filter((c) => c.lifecycle === "SANDBOX_VERIFIED").length} sandbox)
                  </div>
                )}
                {scheduleCount !== null && (
                  <div className="status-chip">
                    Autonomous Schedules: {scheduleCount} (America/Bogota)
                  </div>
                )}
                {ghlCapCount !== null && (
                  <div className="status-chip">GHL Matrix: {ghlCapCount} capabilities</div>
                )}
                {sseSnapshotOk !== null && (
                  <div className="status-chip">
                    SSE Stream: {sseSnapshotOk ? "VERIFIED" : "UNAVAILABLE"}
                  </div>
                )}
                {knowledgeSummary && (
                  <div className="status-chip">Knowledge OS: {knowledgeSummary}</div>
                )}
                {drPosture && (
                  <div className="status-chip">
                    DR Posture: RPO {drPosture.rpoTargetMinutes}m / RTO {drPosture.rtoTargetMinutes}
                    m · Traces: {drPosture.tracesCount}
                  </div>
                )}
                {autonomousOsPulse && (
                  <div className="status-chip">
                    APEX OMNI 12.0 Pulse: {autonomousOsPulse.agenticOffers} agentic offers ·{" "}
                    {autonomousOsPulse.skillCandidates} skill candidates ·{" "}
                    {autonomousOsPulse.confirmedIncidents} incidents ·{" "}
                    {autonomousOsPulse.blockedSecurityEvents} security blocks
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {(active === "REVENUE" || active === "QUANT") && (
          <RevenueQuantWorkspace
            apiBaseUrl={API_BASE_URL}
            workspaceId={workspaceId.trim()}
            bearerToken={bearerToken.trim()}
            view={active}
          />
        )}
      </section>
    </main>
  );
}
