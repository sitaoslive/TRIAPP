"use client";

import { useCallback, useEffect, useState } from "react";
import { DesignShowroomStudio } from "./DesignShowroomStudio";
import {
  autoBuildSkillFromRequest,
  captureOwnerIdea,
  emergencyPauseWorkspaceSkills,
  explainWorkspaceKnowledge,
  fetchAcquisitionDashboard,
  fetchAcquisitionProspects,
  fetchAgenticCommerceCatalog,
  fetchApexBriefing,
  fetchApexPlan,
  type ApexPlanResponse,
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

type Destination = "HOME" | "APEX" | "WORKSPACES" | "STUDIO" | "CONTROL";

const DESTINATIONS: readonly Destination[] = [
  "HOME",
  "APEX",
  "WORKSPACES",
  "STUDIO",
  "CONTROL",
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
    monthlyProfitCents: number;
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
  const [planResult, setPlanResult] = useState<ApexPlanResponse | null>(null);
  const [planRefresh, setPlanRefresh] = useState(0);
  const [planError, setPlanError] = useState<string | null>(null);
  const planJobId = commandResponse?.workspaceId === workspaceId.trim() &&
    commandResponse.intent === "MISSION_PLANNING_QUEUED" ? commandResponse.data?.jobId : undefined;
  useEffect(() => {
    setPlanResult(null);
    setPlanError(null);
    if (!planJobId || !bearerToken.trim() || !workspaceId.trim()) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const poll = async () => {
      try {
        const result = await fetchApexPlan(API_BASE_URL, workspaceId.trim(), planJobId, bearerToken.trim(), controller.signal);
        if (controller.signal.aborted) return;
        setPlanResult(result);
        attempts++;
        if (["pending", "leased"].includes(result.status) && attempts < 15) timer = setTimeout(() => void poll(), 3000);
      } catch (err) {
        if (!controller.signal.aborted) setPlanError(err instanceof Error ? err.message : "Plan verification failed");
      }
    };
    void poll();
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [bearerToken, workspaceId, planJobId, planRefresh]);
  const [actionError, setActionError] = useState<string | null>(null);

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
      setActionError("Owner bearer token is required to load automation templates.");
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
      setActionError("Owner bearer token and Workspace ID are required for Emergency Pause.");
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
      setActionError("Owner bearer token and Workspace ID are required to run due schedules.");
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
      setActionError("Owner bearer token is required to inspect Render readiness.");
      return;
    }
    try {
      const [readiness, catalog] = await Promise.all([
        fetchRenderReadiness(API_BASE_URL, bearerToken.trim()),
        fetchWorkflowCatalog(API_BASE_URL, bearerToken.trim()),
      ]);
      setRenderReadiness(readiness);
      setWorkflowCatalog(catalog);
      if (workspaceId.trim()) {
        const [acq, pilot, prospectsRes] = await Promise.all([
          fetchAcquisitionDashboard(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
          fetchSevenDayPilotReport(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
          fetchAcquisitionProspects(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        ]);
        setAcquisitionDash(acq.dashboard);
        setPilotReport(pilot.report);
        setProspectCount(prospectsRes.prospects.length);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load Render readiness");
    }
  };

  const handleLoadWorkspaces = async () => {
    setActionError(null);
    if (!bearerToken.trim()) {
      setActionError("Owner bearer token is required (fail-closed).");
      return;
    }
    try {
      const data = await fetchWorkspaces(API_BASE_URL, bearerToken.trim());
      setWorkspaces(data.workspaces);
      if (data.workspaces[0] && !workspaceId) {
        setWorkspaceId(data.workspaces[0].workspace.id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load workspaces");
    }
  };

  const handleLoadCapabilities = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner bearer token and workspaceId are required.");
      return;
    }
    try {
      const [
        capData,
        dashData,
        intData,
        extHealth,
        offersData,
        sfData,
        platCapData,
        schedData,
        ghlData,
        drData,
        tracesData,
        traceIntelData,
        agenticCatData,
        incidentsData,
        securityData,
      ] = await Promise.all([
        fetchCapabilitySnapshot(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchRoutingDashboard(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchIntegrityDashboard(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchIntegrationsHealth(API_BASE_URL, bearerToken.trim()),
        fetchRevenueOffers(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchSkillFactoryDashboard(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchPlatformCapabilityRegistry(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchAutonomousScheduleCatalog(API_BASE_URL, bearerToken.trim()),
        fetchGhlCapabilityMatrix(API_BASE_URL, bearerToken.trim()),
        fetchDisasterRecoveryStatus(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchExecutionTraces(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchTraceIntelligenceAnalysis(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchAgenticCommerceCatalog(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchCorrelatedIncidents(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchSecurityPosture(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
      ]);
      setCapabilities(capData.capabilities);
      setRoutingDashboard(dashData.dashboard);
      setIntegrityDashboard(intData.dashboard);
      setIntegrationsHealth(extHealth.integrations);
      setRevenueOffers(offersData.offers);
      setSkillFactoryDash(sfData.dashboard);
      setPlatformCaps(platCapData.capabilities);
      setScheduleCount(schedData.totalSchedules);
      setGhlCapCount(ghlData.capabilities.length);
      setDrPosture({
        rpoTargetMinutes: drData.drStatus.rpoTargetMinutes,
        rtoTargetMinutes: drData.drStatus.rtoTargetMinutes,
        tracesCount: tracesData.traces.length,
      });
      setAutonomousOsPulse({
        skillCandidates: traceIntelData.analysis.skillFoundryCandidates.length,
        repeatedErrors: traceIntelData.analysis.repeatedErrors.length,
        agenticOffers: agenticCatData.catalog.offers.length,
        confirmedIncidents: incidentsData.incidents.confirmedIncidents.length,
        blockedSecurityEvents: securityData.posture.blockedOrQuarantinedEvents,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load capability store");
    }
  };

  const handleRunSyntheticProbes = async () => {
    setActionError(null);
    if (!bearerToken.trim() || !workspaceId.trim()) {
      setActionError("Owner bearer token and workspaceId are required.");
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
      setActionError("Owner bearer token and workspaceId are required.");
      return;
    }
    try {
      const [res, wealthRes, readyRes, inboxRes, weeklyRes] = await Promise.all([
        fetchApexBriefing(API_BASE_URL, workspaceId.trim(), bearerToken.trim(), "es"),
        fetchWealthCenterReport(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchCommercialReadiness(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        fetchUniversalInbox(API_BASE_URL, workspaceId.trim(), bearerToken.trim(), true),
        fetchWeeklyExecutiveReview(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
      ]);
      setApexBriefing(res.briefing);
      const nextMs = wealthRes.report.milestones.find((m) => !m.achieved);
      setWealthCenter({
        operatingStage: wealthRes.report.operatingStage,
        netProfitCents: wealthRes.report.verifiedFinancials.netProfitCents,
        monthlyProfitCents: wealthRes.report.monthlyVerifiedProfitCents,
        nextMilestone: nextMs ? nextMs.label : "All milestones verified",
        fullyAutonomousReady: readyRes.readiness.fullyAutonomousReady,
        unreadInboxCount: inboxRes.conversations.length,
      });
      setWeeklyReview({
        nextMilestone: weeklyRes.review.nextMilestone,
        recommendedPriorityActions: weeklyRes.review.recommendedPriorityActions,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load APEX briefing");
    }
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
      setActionError("Owner bearer token and workspaceId are required.");
      return;
    }
    try {
      const [res, knowledge, sse] = await Promise.all([
        runGovernedProtocolCheck(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
        explainWorkspaceKnowledge(
          API_BASE_URL,
          workspaceId.trim(),
          "verified execution",
          bearerToken.trim(),
        ),
        fetchRealtimeEventStreamSnapshot(API_BASE_URL, workspaceId.trim(), bearerToken.trim()),
      ]);
      setProtocolEnvelope(res.envelope);
      setKnowledgeSummary(knowledge.explanation.explanationSummary);
      setSseSnapshotOk(sse.contentType.includes("text/event-stream"));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Protocol execution failed");
    }
  };

  const handleSendCommand = async (overrideCommand?: string) => {
    setActionError(null);
    const command = (overrideCommand ?? commandInput).trim();
    if (!bearerToken.trim() || !workspaceId.trim() || !command) {
      setActionError("Owner bearer token, workspaceId, and command are required.");
      return;
    }
    try {
      const res = await sendJarvisCommand(
        API_BASE_URL,
        workspaceId.trim(),
        command,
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
        <div className="workspace-pill" role="status">
          {bearerToken.trim()
            ? `Session Active · Workspace: ${workspaceId || "unselected"}`
            : "Context: Owner Session Required (Fail-Closed)"}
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

      <section className="panel" aria-live="polite">
        <h2>{active}</h2>
        {actionError && <p className="muted">Error: {actionError}</p>}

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
              onClick={() => void handleLoadApexBriefing()}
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
                  Wealth Stage: {wealthCenter.operatingStage} · Lifetime ledger profit: $
                  {(wealthCenter.netProfitCents / 100).toFixed(2)}
                </div>
                <div className="status-chip">Month-to-date profit (Colombia): ${(wealthCenter.monthlyProfitCents / 100).toFixed(2)}</div>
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
                aria-label="Quick Idea Title"
              />
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleQuickCaptureIdea()}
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
              <input
                type="password"
                placeholder="Owner Bearer Token (in-memory only)"
                value={bearerToken}
                onChange={(e) => setBearerToken(e.target.value)}
                aria-label="Owner Bearer Token"
              />
              <input
                type="text"
                placeholder="Workspace ID"
                value={workspaceId}
                onChange={(e) => setWorkspaceId(e.target.value)}
                aria-label="Workspace ID"
              />
              <input
                type="text"
                placeholder="Command (e.g. ejecuta el diagnóstico)"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                aria-label="APEX Command"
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
              onClick={() => void handleSendCommand()}
            >
              Send Command to APEX
            </button>
            <button type="button" className="action-btn"
              onClick={() => void handleSendCommand("ejecuta el diagnóstico")}>
              Run Operational Diagnostics ($0)
            </button>
            {commandResponse && commandResponse.workspaceId === workspaceId.trim() && (
              <div className="status-row">
                <div className="status-chip">Intent: {commandResponse.intent}</div>
                <div className="status-chip">Lang: {commandResponse.language.toUpperCase()}</div>
                <p className="muted">{commandResponse.summary}</p>
                {planJobId && (
                  <div>
                    <p className="muted">Advisory plan · {planResult?.jobId === planJobId ? planResult.status : "Checking status"}</p>
                    {planResult?.jobId === planJobId && planResult.status === "completed" && (
                      <div><p style={{ whiteSpace: "pre-wrap" }}>{planResult.plan}</p>
                        <p className="muted">Verified stored artifact · {planResult.modelId} · $0 · No external actions executed</p></div>
                    )}
                    {planError && <p role="alert">{planError}</p>}
                    <button type="button" className="action-btn" onClick={() => setPlanRefresh(i => i + 1)}>Refresh advisory plan</button>
                  </div>
                )}
                {commandResponse.intent === "RUN_OPERATIONAL_CHECKS" && commandResponse.data?.run && (
                  <div>
                    <p className="muted">Local check receipts · {commandResponse.data.run.status}</p>
                    <ul>
                      {commandResponse.data.run.receipts.map(receipt => (
                        <li key={receipt.stepId}>
                          {receipt.stepId}: {receipt.status}
                          {receipt.replayed ? " (replayed)" : ""}
                          {receipt.inspectionId ? ` · SENTINEL ${receipt.inspectionId}` : ""}
                          {receipt.reason ? ` · ${receipt.reason}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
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
              onClick={() => void handleLoadWorkspaces()}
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
                    onClick={() => setWorkspaceId(item.workspace.id)}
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
                value={autoBuildInput}
                onChange={(e) => setAutoBuildInput(e.target.value)}
              />
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleAutoBuildSkill()}
              >
                Auto-Build Certified Skill
              </button>
            </div>
            <div className="status-row">
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleLoadSkillTemplates()}
              >
                Load Automation Templates
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleRunDueSchedules()}
              >
                Run Due Schedules
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => void handlePauseWorkspaceSkills()}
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
                onClick={() => void handleLoadCapabilities()}
              >
                Load Capabilities &amp; Integrity Center
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleRunSyntheticProbes()}
              >
                Run Synthetic Probes ($0)
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleRunGovernedProtocol()}
              >
                Verify 5-Authority Protocol ($0)
              </button>
              <button
                type="button"
                className="action-btn"
                onClick={() => void handleLoadRenderReadiness()}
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
                {capabilities.operationalGraph && <div className="status-chip">
                  Operational graph: {capabilities.operationalGraph.nodes.length} objects / {capabilities.operationalGraph.edges.length} relationships (registry scope)
                </div>}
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
      </section>
    </main>
  );
}
