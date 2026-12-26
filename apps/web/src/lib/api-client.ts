import {
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  SocialPublicationCalendarSchema,
  SocialPublicationApprovalSchema,
  type SocialPublicationApproval,
  type SocialPublicationCalendar,
  type HealthLiveResponse,
  type HealthReadyResponse,
} from "@triapp/contracts";

/**
 * C-012/C-021: every API call has a hard timeout + abort, and an expired
 * owner session is cleared before any authenticated call is attempted.
 * Errors are thrown to callers (never swallowed silently).
 */
export const API_TIMEOUT_MS = 20_000;
export async function apiFetch(
  input: string, init: RequestInit = {}, timeoutMs: number = API_TIMEOUT_MS,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (headers.has("authorization")) {
    const session = loadOwnerSession();
    // Only enforce when a stored session exists and has expired; explicit
    // tokens in tests/kiosk flows without stored session still go through
    // and the server remains the authority (401 surfaces to the caller).
    if (session === null && typeof window !== "undefined" &&
        window.sessionStorage.getItem("triapp.owner.session") !== null) {
      throw new Error("Owner session expired; log in again (fail-closed).");
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  init.signal?.addEventListener("abort", onCallerAbort, { once: true });
  if (init.signal?.aborted) controller.abort();
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted && !init.signal?.aborted) {
      throw new Error(`API request timed out after ${timeoutMs}ms: ${input.split("?")[0]}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", onCallerAbort);
  }
}

/** C-012: settle panels independently; failures are reported per panel. */
export async function settlePanels<T extends Record<string, Promise<unknown>>>(
  panels: T,
): Promise<{ values: { [K in keyof T]: Awaited<T[K]> | null }; errors: string[] }> {
  const entries = Object.entries(panels);
  const settled = await Promise.allSettled(entries.map(([, v]) => v));
  const values = {} as { [K in keyof T]: Awaited<T[K]> | null };
  const errors: string[] = [];
  settled.forEach((r, i) => {
    const key = entries[i]![0] as keyof T;
    if (r.status === "fulfilled") values[key] = r.value as Awaited<T[typeof key]>;
    else {
      values[key] = null;
      errors.push(`${String(key)}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
    }
  });
  return { values, errors };
}

export interface LiveBackendProbe {
  live: HealthLiveResponse | null;
  ready: HealthReadyResponse | null;
  error: string | null;
}

export async function probeBackendHealth(apiBaseUrl: string): Promise<LiveBackendProbe> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  try {
    const [liveR, readyR] = await Promise.allSettled([
      apiFetch(`${normalized}/health/live`, { cache: "no-store" }),
      apiFetch(`${normalized}/health/ready`, { cache: "no-store" }),
    ]);
    const errors: string[] = [];
    let live: HealthLiveResponse | null = null;
    let ready: HealthReadyResponse | null = null;
    if (liveR.status === "fulfilled") {
      live = HealthLiveResponseSchema.parse(await liveR.value.json());
    } else errors.push(`live: ${liveR.reason instanceof Error ? liveR.reason.message : "unreachable"}`);
    if (readyR.status === "fulfilled") {
      ready = HealthReadyResponseSchema.parse(await readyR.value.json());
    } else errors.push(`ready: ${readyR.reason instanceof Error ? readyR.reason.message : "unreachable"}`);
    return { live, ready, error: errors.length ? errors.join("; ") : null };
  } catch (err) {
    return {
      live: null,
      ready: null,
      error: err instanceof Error ? err.message : "Backend API unreachable",
    };
  }
}

export interface CapabilitySnapshotResponse {
  capabilities: {
    generatedAt: string;
    database: { status: string; engine: string };
    coreAgents: Array<{ agentId: string; name: string; maxAutonomyLevel: number; maxCostCentsPerRun: number }>;
    mcpServers: Array<{ serverId: string; name: string; pinnedVersion: string; enabled: boolean }>;
    skills: { certified: number; experimental: number };
    externalProviders: Array<{ id: string; status: "configured" | "unconfigured_fail_closed" }>;
  };
}

export async function fetchCapabilitySnapshot(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<CapabilitySnapshotResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/capabilities?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: {
        authorization: `Bearer ${bearerToken}`,
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Capability store request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as CapabilitySnapshotResponse;
}

export interface WorkspaceListResponse {
  workspaces: Array<{
    workspace: { id: string; slug: string; name: string };
    role: string;
  }>;
}

export async function fetchWorkspaces(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<WorkspaceListResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/workspaces`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`Workspaces request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as WorkspaceListResponse;
}

export interface JarvisCommandApiResponse {
  result: {
    intent: string;
    language: "es" | "en";
    workspaceId: string;
    executedDeterministically: boolean;
    summary: string;
  };
}

export async function sendJarvisCommand(
  apiBaseUrl: string,
  workspaceId: string,
  command: string,
  bearerToken: string,
): Promise<JarvisCommandApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/jarvis/command`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId, command }),
  });
  if (!res.ok) {
    throw new Error(`JARVIS command failed with HTTP ${res.status}`);
  }
  return (await res.json()) as JarvisCommandApiResponse;
}

export interface RoutingDashboardResponse {
  dashboard: {
    totalDecisions: number;
    cacheHits: number;
    freeModelCalls: number;
    paidModelCalls: number;
    totalEstimatedCostCents: number;
    cacheHitRate: number;
  };
}

export async function fetchRoutingDashboard(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<RoutingDashboardResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/agent-manager/dashboard?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Routing dashboard request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as RoutingDashboardResponse;
}

export interface IntegrityDashboardResponse {
  dashboard: {
    releaseGate: {
      approvedForProduction: boolean;
      evaluatedAt: string;
      blockingReasons: string[];
      checks: Array<{ gateId: string; name: string; passed: boolean; detail: string }>;
    };
    journeySummary: {
      total: number;
      sandboxVerified: number;
      liveVerified: number;
      physicalDeviceVerified: number;
      externallyBlocked: number;
      failed: number;
      unverified: number;
    };
    recentEvidenceCount: number;
    openRepairIncidents: number;
    latestProbes: Array<{
      component: string;
      healthState: string;
      latencyMs: number;
      checkedAt: string;
    }>;
  };
}

export async function fetchIntegrityDashboard(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<IntegrityDashboardResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/integrity/dashboard?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Integrity dashboard request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as IntegrityDashboardResponse;
}

export async function triggerSyntheticProbes(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<void> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/integrity/synthetic-probe`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId }),
  });
  if (!res.ok) {
    throw new Error(`Synthetic probe failed with HTTP ${res.status}`);
  }
}

export interface ApexBriefingApiResponse {
  briefing: {
    briefingType: "morning" | "end_of_day";
    language: "es" | "en";
    executiveSummary: string;
    verifiedFinancials: {
      collectedRevenueCents: number;
      netProfitCents: number;
      estimatedAiSpendCents: number;
    };
    commercialPipeline: {
      activeOffers: number;
      topOpportunityTitle: string | null;
      qualifiedLeadsCount: number;
    };
    governanceAndIntegrity: {
      pendingApprovals: number;
      releaseGateApproved: boolean;
      externallyBlockedJourneys: number;
    };
  };
}

export async function fetchApexBriefing(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
  language: "es" | "en" = "es",
): Promise<ApexBriefingApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/apex/briefing?workspaceId=${encodeURIComponent(workspaceId)}&type=morning&lang=${language}`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`APEX briefing request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as ApexBriefingApiResponse;
}

export interface IntegrationsHealthApiResponse {
  integrations: Array<{
    id: string;
    configured: boolean;
    healthState: string;
    detail: string;
  }>;
}

export async function fetchIntegrationsHealth(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<IntegrationsHealthApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/integrations/health`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`Integrations health request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as IntegrationsHealthApiResponse;
}

export interface RevenueOffersApiResponse {
  offers: Array<{
    id: string;
    offerCode: string;
    name: string;
    activePriceCents: number;
    active: boolean;
  }>;
}

export async function fetchRevenueOffers(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<RevenueOffersApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/revenue/offers?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Revenue offers request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as RevenueOffersApiResponse;
}

export interface ProtocolExecutionApiResponse {
  envelope: {
    protocolVersion: string;
    executionId: string;
    status: "completed" | "blocked" | "failed";
    authoritiesInvolved: string[];
    sentinelVerified: boolean;
    financeVerified: boolean;
    actualCostCents: number;
    error: { code: string; message: string; authority: string } | null;
  };
}

export async function runGovernedProtocolCheck(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<ProtocolExecutionApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/protocol/execute`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      workspaceId,
      producerAgent: "hermes-ops",
      capabilityId: "cap:owner-protocol-check",
      idempotencyKey: `ui-proto-${Date.now()}`,
      payload: { trigger: "owner_console" },
      estimatedCostCents: 0,
    }),
  });
  return (await res.json()) as ProtocolExecutionApiResponse;
}

export interface SkillFactoryDashboardApiResponse {
  dashboard: {
    totalSkillPackages: number;
    activeSkills: number;
    certifiedSkills: number;
    pausedSkills?: number;
    importedProcedures: number;
    discoveredOpportunities: number;
    estimatedMonthlyMinutesSaved: number;
    evaluationRuns: number;
    availableTemplates?: number;
  };
}

export async function fetchSkillFactoryDashboard(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<SkillFactoryDashboardApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/skill-factory/dashboard?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Skill Factory dashboard request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as SkillFactoryDashboardApiResponse;
}

export interface AutomationTemplateApiResponse {
  templates: Array<{
    templateId: string;
    name: string;
    department: string;
    pattern: string;
    defaultSkillId: string;
  }>;
}

export async function fetchSkillTemplates(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<AutomationTemplateApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/skill-factory/templates`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`Skill templates request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as AutomationTemplateApiResponse;
}

export async function emergencyPauseWorkspaceSkills(
  apiBaseUrl: string,
  workspaceId: string,
  reason: string,
  bearerToken: string,
): Promise<{ paused: { pausedCount: number; scope: string; workspaceId: string } }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/skill-factory/emergency/pause`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId, scope: "workspace", reason }),
  });
  if (!res.ok) {
    throw new Error(`Emergency pause failed with HTTP ${res.status}`);
  }
  return (await res.json()) as { paused: { pausedCount: number; scope: string; workspaceId: string } };
}

export interface AutoBuildSkillApiResponse {
  built: {
    reusedExistingSkillId: string | null;
    procedureId: string | null;
    skillId: string;
    version: string;
    lifecycleState: string;
    requiresOwnerActivation: boolean;
  };
}

export async function autoBuildSkillFromRequest(
  apiBaseUrl: string,
  workspaceId: string,
  ownerRequest: string,
  department: string,
  bearerToken: string,
): Promise<AutoBuildSkillApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/skill-factory/auto-build`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId, ownerRequest, department }),
  });
  if (!res.ok) {
    throw new Error(`Auto-build skill failed with HTTP ${res.status}`);
  }
  return (await res.json()) as AutoBuildSkillApiResponse;
}

export async function runDueSkillSchedules(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{ run: { dueFound: number; executed: number } }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/skill-factory/schedules/run-due`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId }),
  });
  if (!res.ok) {
    throw new Error(`Run due schedules failed with HTTP ${res.status}`);
  }
  return (await res.json()) as { run: { dueFound: number; executed: number } };
}

export interface RenderReadinessApiResponse {
  platform: string;
  blueprintFile: string;
  n8nRuntimeDependency: boolean;
  services: Array<{ name: string; type: string; status: string }>;
  integrations: Array<{ id: string; status: string; detail: string }>;
}

export async function fetchRenderReadiness(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<RenderReadinessApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/render/readiness`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`Render readiness request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as RenderReadinessApiResponse;
}

export interface NativeWorkflowCatalogApiResponse {
  runtimePlatform: string;
  n8nDependencyRemoved: boolean;
  totalWorkflows: number;
  workflows: Array<{ workflowId: string; family: string; owningEngine: string }>;
}

export async function fetchWorkflowCatalog(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<NativeWorkflowCatalogApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/workflows/catalog`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`Workflow catalog request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as NativeWorkflowCatalogApiResponse;
}

export interface AcquisitionDashboardApiResponse {
  dashboard: {
    totalProspects: number;
    tierAProspects: number;
    suppressedProspects: number;
    certifiedPreviews: number;
    totalReferrals: number;
    unitEconomics: {
      verifiedCollectedRevenueCents: number;
      verifiedNetProfitCents: number;
      cacCents: number | null;
      cacStatus: string;
      activeSubscriptionsCount: number;
      activeMrrCents: number;
    };
  };
}

export async function fetchAcquisitionDashboard(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<AcquisitionDashboardApiResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/acquisition/dashboard?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Acquisition dashboard request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as AcquisitionDashboardApiResponse;
}

export async function upsertProspectBusiness(
  apiBaseUrl: string,
  input: {
    workspaceId: string;
    businessName: string;
    domain: string;
    marketCategory: string;
    sourceProvenance: string;
  },
  bearerToken: string,
): Promise<{ prospect: { id: string; canonicalDomain: string; deduplicated: boolean } }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/acquisition/prospects`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Upsert prospect failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    prospect: { id: string; canonicalDomain: string; deduplicated: boolean };
  };
}

export async function fetchRealtimeEventStreamSnapshot(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{ contentType: string; rawSsePayload: string }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/events/stream?workspaceId=${encodeURIComponent(workspaceId)}&once=true`,
    {
      cache: "no-store",
      headers: { authorization: `Bearer ${bearerToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Realtime SSE stream failed with HTTP ${res.status}`);
  }
  return {
    contentType: res.headers.get("content-type") ?? "",
    rawSsePayload: await res.text(),
  };
}

export async function fetchPlatformCapabilityRegistry(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  capabilities: Array<{
    capabilityId: string;
    domain: string;
    lifecycle: string;
    evidenceBasis: string;
    blocker: string | null;
  }>;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/integrity/capabilities?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Platform capability registry failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    capabilities: Array<{
      capabilityId: string;
      domain: string;
      lifecycle: string;
      evidenceBasis: string;
      blocker: string | null;
    }>;
  };
}

export async function explainWorkspaceKnowledge(
  apiBaseUrl: string,
  workspaceId: string,
  query: string,
  bearerToken: string,
): Promise<{
  explanation: {
    query: string;
    matchedRecords: Array<{ id: string; content: string; provenance: string; confidence: number }>;
    activeConflicts: Array<{ recordAId: string; recordBId: string; reason: string }>;
    explanationSummary: string;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/memory/explain`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId, query }),
  });
  if (!res.ok) {
    throw new Error(`Knowledge explain failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    explanation: {
      query: string;
      matchedRecords: Array<{ id: string; content: string; provenance: string; confidence: number }>;
      activeConflicts: Array<{ recordAId: string; recordBId: string; reason: string }>;
      explanationSummary: string;
    };
  };
}

/** Existing GHL sync endpoint supplies a local, evidence-scoped calendar. */
export async function fetchSocialPublicationCalendar(
  apiBaseUrl: string, workspaceId: string, bearerToken: string, signal?: AbortSignal,
): Promise<SocialPublicationCalendar> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const query = new URLSearchParams({ workspaceId });
  const res = await apiFetch(`${normalized}/v1/ghl/sync-records?${query}`, {
    cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` },
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`Social calendar failed with HTTP ${res.status}`);
  const body = await res.json() as { publicationCalendar?: unknown };
  return SocialPublicationCalendarSchema.parse(body.publicationCalendar);
}

/** Request exact stored content review; never approve, enqueue, or publish. */
export async function requestSocialPublicationApproval(
  apiBaseUrl: string, workspaceId: string, bearerToken: string, scheduleId: string, signal?: AbortSignal,
): Promise<SocialPublicationApproval> {
  const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, "")}/v1/approvals`, {
    method: "POST", headers: { authorization: `Bearer ${bearerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ workspaceId, actionType: "job:social.publishing", targetId: scheduleId,
      summary: "Review stored social publication", estimatedCostCents: 0 }),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`Social approval request failed with HTTP ${res.status}`);
  const body = await res.json() as { approval?: unknown };
  const approval = SocialPublicationApprovalSchema.parse(body.approval);
  if (approval.workspaceId !== workspaceId || approval.targetId !== scheduleId) {
    throw new Error("Social approval response does not match the requested schedule");
  }
  return approval;
}

export async function fetchGhlCapabilityMatrix(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<{
  capabilities: Array<{ capability: string; support: string; sourceOfTruth: string }>;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/ghl/capabilities`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`GHL capability matrix failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    capabilities: Array<{ capability: string; support: string; sourceOfTruth: string }>;
  };
}

export async function fetchAutonomousScheduleCatalog(
  apiBaseUrl: string,
  bearerToken: string,
): Promise<{
  timezone: string;
  totalSchedules: number;
  schedules: Array<{ scheduleKey: string; name: string; cronExpression: string }>;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/schedules/catalog`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    throw new Error(`Autonomous schedule catalog failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    timezone: string;
    totalSchedules: number;
    schedules: Array<{ scheduleKey: string; name: string; cronExpression: string }>;
  };
}

export async function createYouTubeProductionPlan(
  apiBaseUrl: string,
  input: {
    workspaceId: string;
    channelHandle: string;
    format: "educational_faceless" | "original_ranking_editorial" | "product_showcase";
    topic: string;
    licenseType: "original_trinity" | "licensed_stock" | "public_domain" | "unauthorized_viral_clip";
    rankingTopics?: string[];
  },
  bearerToken: string,
): Promise<{ plan: { id: string; rightsValidated: boolean; revenueStatus: string } }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/youtube/plans`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`YouTube production plan failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    plan: { id: string; rightsValidated: boolean; revenueStatus: string };
  };
}

export async function exportSkillPackage(
  apiBaseUrl: string,
  workspaceId: string,
  skillKey: string,
  bearerToken: string,
): Promise<{ package: { skillKey: string; version: string; skillMarkdown: string } }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/skill-factory/packages/export?workspaceId=${encodeURIComponent(workspaceId)}&skillKey=${encodeURIComponent(skillKey)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Export skill package failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    package: { skillKey: string; version: string; skillMarkdown: string };
  };
}

export async function runSkillTestLabFixtures(
  apiBaseUrl: string,
  input: {
    workspaceId: string;
    skillKey: string;
    fixtures: Array<{ name: string; input: Record<string, unknown>; expectedKeys: string[] }>;
  },
  bearerToken: string,
): Promise<{
  report: { externalSideEffectsBlocked: boolean; actualCostCents: number; passedCases: number; totalCases: number };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/skill-factory/test-lab/run`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Skill Test Lab run failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    report: { externalSideEffectsBlocked: boolean; actualCostCents: number; passedCases: number; totalCases: number };
  };
}

export async function analyzeSkillDependencyImpact(
  apiBaseUrl: string,
  workspaceId: string,
  capabilityId: string,
  bearerToken: string,
): Promise<{
  impact: {
    changedCapabilityId: string;
    impactedSkills: Array<{ skillKey: string; version: string; requiresRecertification: boolean }>;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/skill-factory/dependencies/impact?workspaceId=${encodeURIComponent(workspaceId)}&capabilityId=${encodeURIComponent(capabilityId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Skill dependency impact failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    impact: {
      changedCapabilityId: string;
      impactedSkills: Array<{ skillKey: string; version: string; requiresRecertification: boolean }>;
    };
  };
}

export async function fetchAcquisitionProspects(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  prospects: Array<{
    id: string;
    businessName: string;
    canonicalDomain: string;
    qualificationScore: number;
    qualificationTier: string;
    stage: string;
    suppressed: boolean;
  }>;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/acquisition/prospects?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Acquisition prospects request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    prospects: Array<{
      id: string;
      businessName: string;
      canonicalDomain: string;
      qualificationScore: number;
      qualificationTier: string;
      stage: string;
      suppressed: boolean;
    }>;
  };
}

export async function fetchSevenDayPilotReport(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  report: {
    prospectsResearched: number;
    qualifiedTierA: number;
    verifiedPaidSales: number;
    verifiedRevenueCents: number;
    pilotSucceeded: boolean;
    honestStatus: string;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/acquisition/pilot/report?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`7-day pilot report request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    report: {
      prospectsResearched: number;
      qualifiedTierA: number;
      verifiedPaidSales: number;
      verifiedRevenueCents: number;
      pilotSucceeded: boolean;
      honestStatus: string;
    };
  };
}

export async function fetchUniversalInbox(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
  unreadOnly = false,
): Promise<{
  conversations: Array<{
    id: string;
    customerId: string;
    channel: string;
    latestMessage: string;
    intent: string;
    urgency: string;
    assignedAgentId: string | null;
    unread: boolean;
  }>;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/inbox?workspaceId=${encodeURIComponent(workspaceId)}&unreadOnly=${String(unreadOnly)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Universal inbox request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    conversations: Array<{
      id: string;
      customerId: string;
      channel: string;
      latestMessage: string;
      intent: string;
      urgency: string;
      assignedAgentId: string | null;
      unread: boolean;
    }>;
  };
}

export async function fetchCustomer360(
  apiBaseUrl: string,
  workspaceId: string,
  customerId: string,
  bearerToken: string,
): Promise<{
  customer360: {
    profile: { id: string; email: string; fullName: string; journeyState: string };
    verifiedOrdersCount: number;
    lifetimeValueCents: number;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/customers/360?workspaceId=${encodeURIComponent(workspaceId)}&customerId=${encodeURIComponent(customerId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Customer 360 request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    customer360: {
      profile: { id: string; email: string; fullName: string; journeyState: string };
      verifiedOrdersCount: number;
      lifetimeValueCents: number;
    };
  };
}

export async function runGlobalSearch(
  apiBaseUrl: string,
  workspaceId: string,
  query: string,
  bearerToken: string,
): Promise<{
  results: {
    workspaceId: string;
    query: string;
    totalMatches: number;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/search/global`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({ workspaceId, query }),
  });
  if (!res.ok) {
    throw new Error(`Global search request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    results: {
      workspaceId: string;
      query: string;
      totalMatches: number;
    };
  };
}

export async function fetchWealthCenterReport(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  report: {
    workspaceId: string;
    operatingStage: string;
    verifiedFinancials: { netProfitCents: number; collectedRevenueCents: number };
    milestones: Array<{ id: string; label: string; achieved: boolean; remainingGapCents: number }>;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/wealth/center?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Wealth Center request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    report: {
      workspaceId: string;
      operatingStage: string;
      verifiedFinancials: { netProfitCents: number; collectedRevenueCents: number };
      milestones: Array<{ id: string; label: string; achieved: boolean; remainingGapCents: number }>;
    };
  };
}

export async function fetchCommercialReadiness(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  readiness: {
    workspaceId: string;
    fullyAutonomousReady: boolean;
    dimensions: Record<string, string>;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/wealth/readiness?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Commercial readiness request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    readiness: {
      workspaceId: string;
      fullyAutonomousReady: boolean;
      dimensions: Record<string, string>;
    };
  };
}

export async function fetchWeeklyExecutiveReview(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  review: {
    workspaceId: string;
    operatingStage: string;
    verifiedNetProfitCents: number;
    nextMilestone: string;
    recommendedPriorityActions: string[];
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/wealth/weekly-review?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Weekly executive review request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    review: {
      workspaceId: string;
      operatingStage: string;
      verifiedNetProfitCents: number;
      nextMilestone: string;
      recommendedPriorityActions: string[];
    };
  };
}

export async function captureOwnerIdea(
  apiBaseUrl: string,
  workspaceId: string,
  title: string,
  description: string,
  businessArea: string,
  bearerToken: string,
): Promise<{
  idea: { id: string; title: string; triageStatus: string };
  duplicateDetected: boolean;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/wealth/ideas`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      workspaceId,
      title,
      description,
      businessArea,
      sourceChannel: "hq_console",
    }),
  });
  if (!res.ok) {
    throw new Error(`Idea capture failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    idea: { id: string; title: string; triageStatus: string };
    duplicateDetected: boolean;
  };
}

export async function fetchExecutionTraces(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  traces: Array<{
    id: string;
    agentId: string;
    capabilityId: string;
    status: string;
    costCents: number;
    durationMs: number;
  }>;
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/observability/traces?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Execution traces request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    traces: Array<{
      id: string;
      agentId: string;
      capabilityId: string;
      status: string;
      costCents: number;
      durationMs: number;
    }>;
  };
}

export async function fetchDisasterRecoveryStatus(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  drStatus: {
    workspaceId: string;
    rpoTargetMinutes: number;
    rtoTargetMinutes: number;
    backupMechanism: string;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/observability/dr-status?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Disaster recovery status request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    drStatus: {
      workspaceId: string;
      rpoTargetMinutes: number;
      rtoTargetMinutes: number;
      backupMechanism: string;
    };
  };
}

export async function fetchTraceIntelligenceAnalysis(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  analysis: {
    workspaceId: string;
    tracesAnalyzed: number;
    repeatedErrors: Array<{ capabilityId: string; errorClassification: string; count: number }>;
    skillFoundryCandidates: Array<{ capabilityId: string; completedCount: number }>;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/observability/traces/analyze?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Trace intelligence analysis failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    analysis: {
      workspaceId: string;
      tracesAnalyzed: number;
      repeatedErrors: Array<{ capabilityId: string; errorClassification: string; count: number }>;
      skillFoundryCandidates: Array<{ capabilityId: string; completedCount: number }>;
    };
  };
}

export async function fetchAgenticCommerceCatalog(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  catalog: {
    catalogSchemaVersion: string;
    workspaceId: string;
    offers: Array<{ stableId: string; code: string; name: string; priceCents: number; availableForCheckout: boolean }>;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/agentic-commerce/catalog?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Agentic commerce catalog request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    catalog: {
      catalogSchemaVersion: string;
      workspaceId: string;
      offers: Array<{ stableId: string; code: string; name: string; priceCents: number; availableForCheckout: boolean }>;
    };
  };
}

export async function fetchCreativeTasteProfile(
  apiBaseUrl: string,
  workspaceId: string,
  brandProfile: string,
  bearerToken: string,
): Promise<{
  profile: {
    workspaceId: string;
    brandProfile: string;
    approvedCount: number;
    rejectedCount: number;
    hillClimbingReady: boolean;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/learning/creative-taste/profile?workspaceId=${encodeURIComponent(workspaceId)}&brandProfile=${encodeURIComponent(brandProfile)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Creative taste profile request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    profile: {
      workspaceId: string;
      brandProfile: string;
      approvedCount: number;
      rejectedCount: number;
      hillClimbingReady: boolean;
    };
  };
}

export async function fetchCorrelatedIncidents(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  incidents: {
    workspaceId: string;
    confirmedIncidents: Array<{
      fingerprint: string;
      capabilityId: string;
      occurrences: number;
      escalateToSoftwareFactory: boolean;
    }>;
    deadLetterOutboxCount: number;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/observability/incidents/correlate?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Incident correlation request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    incidents: {
      workspaceId: string;
      confirmedIncidents: Array<{
        fingerprint: string;
        capabilityId: string;
        occurrences: number;
        escalateToSoftwareFactory: boolean;
      }>;
      deadLetterOutboxCount: number;
    };
  };
}

export async function fetchSecurityPosture(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<{
  posture: {
    workspaceId: string;
    releaseBlockedByCriticalFindings: boolean;
    blockedOrQuarantinedEvents: number;
    rejectedOssDependencies: number;
    constitutionalGuards: {
      prepaidOnlyDailyCeilingCents: number;
      zeroN8nRuntimeDependency: boolean;
      zeroFalProviderAllowed: boolean;
    };
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/sentinel/security-posture?workspaceId=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Security posture request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    posture: {
      workspaceId: string;
      releaseBlockedByCriticalFindings: boolean;
      blockedOrQuarantinedEvents: number;
      rejectedOssDependencies: number;
      constitutionalGuards: {
        prepaidOnlyDailyCeilingCents: number;
        zeroN8nRuntimeDependency: boolean;
        zeroFalProviderAllowed: boolean;
      };
    };
  };
}

export interface ShowroomCatalogResponse {
  brandPreset: "atome_design" | "only_home_demo" | "custom_workspace";
  palettes: Array<{ index: number; name: string; description: string; colors: string[] }>;
  rooms: string[];
  styles: string[];
  concepts: string[];
  catalog: Array<{
    id: string;
    sku: string;
    name: string;
    category: string;
    finish: string;
    price: number;
    currency: "USD" | "COP";
  }>;
}

export interface ShowroomRecommendationResponse {
  recommendation: {
    source: "deterministic_catalog_engine";
    model: string;
    currency: "USD" | "COP";
    summary: string;
    totalPrice: number;
    withinBudget: boolean;
    recommendedItems: Array<{ id: string; sku: string; name: string; price: number; reason: string }>;
    layoutTitle: string;
    layoutFlowTip: string;
    layoutZones: Array<{
      id?: string;
      label: string;
      category: string;
      x: number;
      y: number;
      w: number;
      h: number;
      rotation: number;
      placementNote: string;
    }>;
  };
}

export async function fetchShowroomCatalog(
  apiBaseUrl: string,
  workspaceId: string,
  brandPreset: "atome_design" | "only_home_demo" | "custom_workspace",
  bearerToken: string,
): Promise<ShowroomCatalogResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(
    `${normalized}/v1/showroom/catalog?workspaceId=${encodeURIComponent(workspaceId)}&brandPreset=${encodeURIComponent(brandPreset)}`,
    { cache: "no-store", headers: { authorization: `Bearer ${bearerToken}` } },
  );
  if (!res.ok) {
    throw new Error(`Showroom catalog request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as ShowroomCatalogResponse;
}

export async function recommendShowroomLayout(
  apiBaseUrl: string,
  input: {
    workspaceId: string;
    brandPreset: "atome_design" | "only_home_demo" | "custom_workspace";
    roomCategory: string;
    style: string;
    conceptTier: "Esencial" | "Equilibrio" | "Signature";
    budgetAmount: number;
    strictBudget: boolean;
    paletteIndex?: number;
    styleNotes?: string;
  },
  bearerToken: string,
): Promise<ShowroomRecommendationResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/showroom/recommend`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Showroom recommendation failed with HTTP ${res.status}`);
  }
  return (await res.json()) as ShowroomRecommendationResponse;
}

export async function saveShowroomSession(
  apiBaseUrl: string,
  input: {
    workspaceId: string;
    brandPreset: "atome_design" | "only_home_demo" | "custom_workspace";
    style: string;
    paletteIndex: number;
    budgetAmount: number;
    strictBudget: boolean;
    conceptTier: "Esencial" | "Equilibrio" | "Signature";
    rooms: Array<{ id: string; category: string }>;
    items: Array<{ id: string; roomId: string; quantity: number; selected: boolean }>;
    notes?: string;
  },
  bearerToken: string,
): Promise<{
  session: {
    id: string;
    revision: number;
    currency: "USD" | "COP";
    totalPrice: number;
    withinBudget: boolean;
    expiresAt: string;
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/showroom/sessions`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Save showroom session failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    session: {
      id: string;
      revision: number;
      currency: "USD" | "COP";
      totalPrice: number;
      withinBudget: boolean;
      expiresAt: string;
    };
  };
}

export async function createShowroomShareQr(
  apiBaseUrl: string,
  input: { workspaceId: string; sessionId: string; ttlHours?: number },
  bearerToken: string,
): Promise<{ share: { shareId: string; shareToken: string; expiresAt: string; readOnly: true } }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/showroom/shares`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Create showroom share failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    share: { shareId: string; shareToken: string; expiresAt: string; readOnly: true };
  };
}

export async function analyzeShowroomRoom(
  apiBaseUrl: string,
  input: { workspaceId: string; currentRoom: string; notes?: string; hasPhoto?: boolean; photoDataUrl?: string; consentGranted?: boolean },
  bearerToken: string,
): Promise<{
  analysis: {
    detectedRoom: string;
    detectedStyle: string;
    suggestedPaletteIndex: number;
    lighting: string;
    materials: string[];
    reason: string;
    confidence: "media" | "referencia";
    source?: "notes_only" | "authorized_vision_provider";
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/showroom/analyze-room`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Analyze showroom room failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    analysis: {
      detectedRoom: string;
      detectedStyle: string;
      suggestedPaletteIndex: number;
      lighting: string;
      materials: string[];
      reason: string;
      confidence: "media" | "referencia";
    };
  };
}

export async function convertShowroomToLeadAndOrder(
  apiBaseUrl: string,
  input: {
    workspaceId: string;
    sessionId: string;
    customerName: string;
    customerEmail: string;
    customerPhone?: string;
    consentGranted: boolean;
    productIdForCheckout?: string;
  },
  bearerToken: string,
): Promise<{
  conversion: {
    customerId: string;
    sessionId: string;
    orderId: string | null;
    status: "lead_captured" | "lead_and_order_created";
  };
}> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/showroom/convert-to-order`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Showroom lead/order conversion failed with HTTP ${res.status}`);
  }
  return (await res.json()) as {
    conversion: {
      customerId: string;
      sessionId: string;
      orderId: string | null;
      status: "lead_captured" | "lead_and_order_created";
    };
  };
}

export interface OwnerLoginResponse { token: string; tokenType: string; expiresInSeconds: number; userId: string }

/** A-003/C-010: owner login against env-configured server credential. Fail-closed. */
export async function loginOwner(apiBaseUrl: string, email: string, password: string): Promise<OwnerLoginResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/auth/login`, {
    method: "POST", cache: "no-store", credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Owner login failed with HTTP ${res.status}`);
  return (await res.json()) as OwnerLoginResponse;
}

/** C-021: refresh with server-side rotation (old token revoked). */
export async function refreshOwnerSession(
  apiBaseUrl: string, bearerToken: string,
): Promise<OwnerLoginResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/auth/refresh`, {
    method: "POST", cache: "no-store", credentials: "include",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: "{}",
  });
  if (!res.ok) throw new Error(`Session refresh failed with HTTP ${res.status}; log in again`);
  return (await res.json()) as OwnerLoginResponse;
}

/** C-021: server logout (revokes token + push tokens, clears cookie). */
export async function logoutOwner(apiBaseUrl: string, bearerToken: string): Promise<void> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/auth/logout`, {
    method: "POST", cache: "no-store", credentials: "include",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearerToken}` },
    body: "{}",
  });
  if (!res.ok) throw new Error(`Logout failed with HTTP ${res.status}`);
}

/** C-021: visible session state (user + expiry) from the server. */
export async function fetchOwnerSession(
  apiBaseUrl: string, bearerToken: string,
): Promise<{ userId: string; expiresAt: number; expiresInSeconds: number }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/auth/session`, {
    method: "GET", cache: "no-store", credentials: "include",
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) throw new Error(`Session check failed with HTTP ${res.status}`);
  return (await res.json()) as { userId: string; expiresAt: number; expiresInSeconds: number };
}

const SESSION_KEY = "triapp.owner.session";
export interface OwnerSession { token: string; expiresAtEpochMs: number; userId: string }
export function saveOwnerSession(session: OwnerSession): void {
  try { window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* in-memory only */ }
}
export function loadOwnerSession(nowEpochMs: number = Date.now()): OwnerSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OwnerSession;
    if (!parsed.token || parsed.expiresAtEpochMs <= nowEpochMs) { clearOwnerSession(); return null; }
    return parsed;
  } catch { return null; }
}
export function sessionSecondsRemaining(
  session: OwnerSession | null, nowEpochMs: number = Date.now(),
): number {
  if (!session) return 0;
  return Math.max(0, Math.floor((session.expiresAtEpochMs - nowEpochMs) / 1000));
}
export function clearOwnerSession(): void {
  try { window.sessionStorage.removeItem(SESSION_KEY); } catch { /* noop */ }
}

/** A-018/C-013: public showroom share resolve — share token only, no bearer/workspace. */
export interface ResolvedShowroomShare {
  shareId: string;
  expiresAt: string;
  readOnly: true;
  snapshot: Record<string, unknown>;
}
export async function resolveShowroomShare(
  apiBaseUrl: string, shareToken: string,
): Promise<{ share: ResolvedShowroomShare }> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}/v1/showroom/shares/resolve`, {
    method: "POST", cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ shareToken }),
  });
  if (!res.ok) throw new Error(`Share resolve failed with HTTP ${res.status}`);
  return (await res.json()) as { share: ResolvedShowroomShare };
}

// ---------------------------------------------------------------------------
// Partition D: Digital Revenue Engine + TRINITY QUANT client.
// Every function calls a real /v1/revenue/* or /v1/quant/* route; errors
// surface with the server message (never swallowed, never fabricated).
// ---------------------------------------------------------------------------
async function rqRequest<T>(
  apiBaseUrl: string, bearerToken: string, path: string, body?: unknown,
): Promise<T> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await apiFetch(`${normalized}${path}`, {
    method: body === undefined ? "GET" : "POST",
    cache: "no-store",
    headers: {
      authorization: `Bearer ${bearerToken}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => null)) as
    | { error?: { message?: string } } | T | null;
  if (!res.ok) {
    const message = (json as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed with HTTP ${res.status}: ${path.split("?")[0]}`);
  }
  return json as T;
}
const rqWs = (workspaceId: string) => `workspaceId=${encodeURIComponent(workspaceId)}`;

export interface RevenueBusiness {
  id: string; workspaceId: string; typeId: string; brandId: string;
  name: string; slug: string; status: string; automationMode: string;
  budget: { dailySpendCapMinor: number; monthlySpendCapMinor: number; currency: string; prepaidOnly: boolean };
}
export interface RevenueOverviewResponse {
  verifiedRevenueCents: number;
  businesses: RevenueBusiness[];
  outstandingRoyalties: Array<{ currency: string; outstandingMinor: number }>;
  marketplaces: Array<{
    definition: { id: string; displayName: string; manualOnly: boolean; setupInstructions: string };
    connection: { state: string } | null;
  }>;
  pendingApprovals: Array<{ id: string; actionType: string; targetId: string; summary: string; status: string }>;
  honesty: string;
}
export const fetchRevenueOverview = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<RevenueOverviewResponse>(apiBaseUrl, bearerToken, `/v1/revenue/overview?${rqWs(workspaceId)}`);
export const fetchRevenueBusinessTypes = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ businessTypes: Array<{ id: string; displayName: string; priority: string; defaultBrand: string }>; brands: Array<{ id: string; displayName: string; focus: string }> }>(
    apiBaseUrl, bearerToken, `/v1/revenue/business-types?${rqWs(workspaceId)}`);
export const createRevenueBusiness = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; typeId: string; name: string },
) => rqRequest<{ business: RevenueBusiness }>(apiBaseUrl, bearerToken, "/v1/revenue/businesses", input);
export const revenueBusinessAction = (
  apiBaseUrl: string, bearerToken: string,
  action: "pause" | "emergency-stop" | "resume" | "archive",
  input: { workspaceId: string; businessId: string; reason?: string },
) => rqRequest<{ business: RevenueBusiness }>(
  apiBaseUrl, bearerToken, `/v1/revenue/businesses/${action}`,
  action === "resume" ? { workspaceId: input.workspaceId, businessId: input.businessId } : input);
export const fetchPilotCatalogue = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ pilots: Array<{ id: string; kind: string; title: string; status: string; planningPriceMinor: number; productionChecklist: string[] }>; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/revenue/pilot-catalogue?${rqWs(workspaceId)}`);
export interface KdpProjectSummary {
  id: string; businessId: string; workingTitle: string; stage: string;
  specs: { trimWidthIn: number; trimHeightIn: number; ink: string; paper: string; illustrationCount: number; pageCount: number; singleSided: boolean; bleed: boolean };
  listPriceMinor: number | null; currency: string; isSample: boolean;
}
export const fetchKdpProjects = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ projects: KdpProjectSummary[]; stages: string[] }>(
    apiBaseUrl, bearerToken, `/v1/revenue/kdp/projects?${rqWs(workspaceId)}`);
export const createKdpProject = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; businessId: string; category: string; workingTitle: string; authorName: string; illustrationCount: number },
) => rqRequest<{ project: KdpProjectSummary }>(apiBaseUrl, bearerToken, "/v1/revenue/kdp/projects", {
  workspaceId: input.workspaceId, businessId: input.businessId, category: input.category,
  workingTitle: input.workingTitle, authorName: input.authorName,
  specs: { illustrationCount: input.illustrationCount },
});
export const kdpProjectAction = (
  apiBaseUrl: string, bearerToken: string,
  action: "rights-screen" | "preflight" | "royalty-quote",
  input: { workspaceId: string; projectId: string },
) => rqRequest<Record<string, unknown>>(
  apiBaseUrl, bearerToken, `/v1/revenue/kdp/projects/${action}`, input);
export const setKdpMetadata = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; projectId: string; listPriceMinor: number; description: string; keywords: string[]; bisacCategories: string[] },
) => rqRequest<{ project: KdpProjectSummary }>(
  apiBaseUrl, bearerToken, "/v1/revenue/kdp/projects/metadata", input);
export interface RoyaltyQuoteResponse {
  royaltyQuote: {
    scheduleVersion: string; listPriceMinor: number; royaltyRateBps: number;
    grossRoyaltyMinor: number; printingCostMinor: number; royaltyPerUnitMinor: number;
    warnings: string[];
  };
  scheduleVersions: string[];
}
export const quoteKdpRoyalty = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; listPriceMinor: number; pageCount: number },
) => rqRequest<RoyaltyQuoteResponse>(apiBaseUrl, bearerToken, "/v1/revenue/kdp/royalty-quote", input);
export const fetchRevenueProducts = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ products: Array<{ id: string; name: string; status: string; basePriceMinor: number; currency: string }>; bundles: Array<{ id: string; name: string; priceMinor: number; currency: string }> }>(
    apiBaseUrl, bearerToken, `/v1/revenue/products?${rqWs(workspaceId)}`);
export const createRevenueProduct = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; businessId: string; name: string; basePriceMinor: number },
) => rqRequest<{ product: { id: string; name: string; status: string } }>(
  apiBaseUrl, bearerToken, "/v1/revenue/products", {
    ...input,
    licenseTiers: [{
      id: "personal", priceMinor: input.basePriceMinor, currency: "USD",
      maxEndProducts: null, resaleOfSourceAllowed: false, attributionRequired: false,
    }],
  });
export const fetchRevenueMarketplaces = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ marketplaces: Array<{ definition: { id: string; displayName: string; manualOnly: boolean; setupInstructions: string }; connection: { state: string } | null; apiConnected: boolean }> }>(
    apiBaseUrl, bearerToken, `/v1/revenue/marketplaces?${rqWs(workspaceId)}`);
export const evaluateMarketplace = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; marketplaceId: string },
) => rqRequest<{ connection: { state: string; setupInstructions: string } }>(
  apiBaseUrl, bearerToken, "/v1/revenue/marketplaces/evaluate", input);
export const fetchRevenueFinanceReport = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ report: { totals: Array<{ currency: string; netMinor: number; royaltiesEarnedMinor: number; payoutsReceivedMinor: number }> }; outstandingRoyalties: Array<{ currency: string; outstandingMinor: number }> }>(
    apiBaseUrl, bearerToken, `/v1/revenue/finance/report?${rqWs(workspaceId)}&basis=actual`);
export const prepareMarketingCampaign = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; businessId: string; title: string; copy: string; audience: string },
) => rqRequest<{ campaign: { status: string; channel: string }; note: string }>(
  apiBaseUrl, bearerToken, "/v1/revenue/marketing/campaigns/prepare",
  { ...input, channel: "ghl_social_planner" });

export interface QuantStatusResponse {
  mode: string; liveEnabled: boolean;
  broker: { paper: string; live: string; liveBroker: string };
  halts: Array<{ scope: string; scopeId: string; level: string; reason: string }>;
  orderRoutingConfigured: boolean; note: string;
}
export const fetchQuantStatus = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<QuantStatusResponse>(apiBaseUrl, bearerToken, `/v1/quant/status?${rqWs(workspaceId)}`);
export const fetchQuantStrategies = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ strategies: Array<{ id: string; version: string; description: string; attribution: string }>; mode: string }>(
    apiBaseUrl, bearerToken, `/v1/quant/strategies?${rqWs(workspaceId)}`);
export const fetchQuantRiskPolicy = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ riskLimits: Record<string, unknown>; mode: string; liveEnabled: boolean }>(
    apiBaseUrl, bearerToken, `/v1/quant/risk-policy?${rqWs(workspaceId)}`);
export const fetchQuantBots = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ bots: Array<{ descriptor: { id: string; description: string; reportingDelay: string }; status: string }>; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/quant/bots?${rqWs(workspaceId)}`);
export const fetchQuantExperiments = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ experiments: Array<{ id: string; strategyId: string; certified: boolean }>; champion: unknown }>(
    apiBaseUrl, bearerToken, `/v1/quant/experiments?${rqWs(workspaceId)}`);
export const quantEmergencyAction = (
  apiBaseUrl: string, bearerToken: string,
  action: "pause" | "kill" | "resume",
  input: { workspaceId: string; reason?: string },
) => rqRequest<{ halts: Array<{ scope: string; level: string }> }>(
  apiBaseUrl, bearerToken, `/v1/quant/emergency/${action}`,
  action === "resume" ? { workspaceId: input.workspaceId } : input);
export const runQuantBacktest = (
  apiBaseUrl: string, bearerToken: string,
  input: { workspaceId: string; strategyId: string; initialCash: number; series: unknown[] },
) => rqRequest<{ backtest: { report: Record<string, number | string>; finalCash: number }; environment: string; note: string }>(
  apiBaseUrl, bearerToken, "/v1/quant/backtest", input);

export const fetchQuantUpstream = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ repo: string; pinnedSha: string; strategies: unknown[]; bots: unknown[]; desks: unknown[]; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/quant/upstream?${rqWs(workspaceId)}`);
export const fetchQuantBrokers = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ brokers: Array<{ id: string; displayName?: string }>; liveEnabled: boolean; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/quant/brokers?${rqWs(workspaceId)}`);
export const fetchQuantDesk = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ coordinator: string; workflows: Array<{ cadence: string }>; liveEnabled: boolean }>(
    apiBaseUrl, bearerToken, `/v1/quant/desk?${rqWs(workspaceId)}`);
export const fetchQuantDivision = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ report: Record<string, unknown>; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/quant/division?${rqWs(workspaceId)}`);
export const fetchQwen4Status = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ config: { status: string; enabled: boolean; freeOnly: boolean; aiPaidFallbackEnabled: boolean; aiDailyBudgetUsd: number };
    controlCenter: { qwen4: { modelId: string; availability: string; connected: boolean; freeQuotaVerified: boolean; revisionPinned: boolean } };
    honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/model-gateway/qwen4?${rqWs(workspaceId)}`);

export const fetchGrowthStatus = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ automationMode: string; outboundEnabled: boolean; externalPublicationEnabled: boolean;
    sellbirdLicenseReview: string; verifiedRevenueUsd: number; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/growth/status?${rqWs(workspaceId)}`);
export const fetchGrowthPilots = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ pilots: Array<{ id: string; classification: string }>; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/growth/pilots?${rqWs(workspaceId)}`);
export const fetchVenturesStatus = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ capability: string; outboundEnabled: boolean; externalPublicationEnabled: boolean;
    verifiedRevenueUsd: number; authoritativeCrm: string; productionStatus: string; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/ventures/status?${rqWs(workspaceId)}`);
export const fetchVenturesPilots = (apiBaseUrl: string, workspaceId: string, bearerToken: string) =>
  rqRequest<{ pilots: Array<{ id: string; classification: string; passed: boolean }>; honesty: string }>(
    apiBaseUrl, bearerToken, `/v1/ventures/pilots?${rqWs(workspaceId)}`);
