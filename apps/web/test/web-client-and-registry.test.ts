import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../../api/src/app.js";
import { loadConfig } from "../../api/src/config/env.js";
import { applyCoreSchema } from "../../api/src/db/schema.js";
import { SqliteDatabaseClient } from "../../api/src/db/sqlite.js";
import { createLogger } from "../../api/src/logging/logger.js";
import { FRONTEND_ACTION_REGISTRY } from "../src/lib/action-registry.js";
import {
  analyzeShowroomRoom,
  analyzeSkillDependencyImpact,
  autoBuildSkillFromRequest,
  convertShowroomToLeadAndOrder,
  createShowroomShareQr,
  createYouTubeProductionPlan,
  emergencyPauseWorkspaceSkills,
  explainWorkspaceKnowledge,
  exportSkillPackage,
  fetchAcquisitionDashboard,
  fetchAgenticCommerceCatalog,
  fetchApexBriefing,
  fetchAutonomousScheduleCatalog,
  fetchCapabilitySnapshot,
  fetchCorrelatedIncidents,
  fetchCreativeTasteProfile,
  fetchGhlCapabilityMatrix,
  fetchIntegrationsHealth,
  fetchIntegrityDashboard,
  fetchPlatformCapabilityRegistry,
  fetchRealtimeEventStreamSnapshot,
  fetchRenderReadiness,
  fetchRevenueOffers,
  fetchProductRevenuePortfolio,
  registerDraftRevenueProduct,
  fetchRoutingDashboard,
  fetchSecurityPosture,
  fetchShowroomCatalog,
  fetchSkillFactoryDashboard,
  fetchSkillTemplates,
  fetchTraceIntelligenceAnalysis,
  fetchUniversalInbox,
  fetchWorkflowCatalog,
  fetchWorkspaces,
  probeBackendHealth,
  recommendShowroomLayout,
  runDueSkillSchedules,
  runGlobalSearch,
  runGovernedProtocolCheck,
  runSkillTestLabFixtures,
  saveShowroomSession,
  sendJarvisCommand,
  triggerSyntheticProbes,
  upsertProspectBusiness,
} from "../src/lib/api-client.js";

const TEST_SECRET = "test-secret-for-trinity-web-client-e2e-verification-32chars";

describe("Trinity HQ Web Client & Action Registry — Full Frontend-to-Backend Contract Wiring", () => {
  const openServers: Server[] = [];
  const openDbs: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    for (const s of openServers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
  });

  it("verifies FRONTEND_ACTION_REGISTRY has zero duplicate actionIds and complete metadata", () => {
    const ids = FRONTEND_ACTION_REGISTRY.map((a) => a.actionId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(20);
    for (const action of FRONTEND_ACTION_REGISTRY) {
      expect(action.intent.trim().length).toBeGreaterThan(5);
      expect(action.target.trim().length).toBeGreaterThan(3);
      expect(action.errorBehavior.trim().length).toBeGreaterThan(5);
      expect(action.testReference.trim().length).toBeGreaterThan(3);
    }
  });

  it("executes all 18 typed web api-client functions end-to-end against a real live @triapp/api server", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const token = app.services.auth.signToken("owner-daniela");

    // Seed workspace directly via API
    const wsCreate = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "ws-web-e2e", name: "Trinity Web E2E" }),
    });
    const workspaceId = ((await wsCreate.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Health probes
    const health = await probeBackendHealth(baseUrl);
    expect(health.live?.status).toBe("ok");
    expect(health.ready?.status).toBe("ready");
    expect(health.error).toBeNull();

    // 2. Workspaces & Capabilities
    const wsList = await fetchWorkspaces(baseUrl, token);
    expect(wsList.workspaces).toHaveLength(1);
    const caps = await fetchCapabilitySnapshot(baseUrl, workspaceId, token);
    expect(caps.capabilities.coreAgents.length).toBeGreaterThanOrEqual(5);

    // 3. Routing, Integrity & Synthetic Probes
    const routing = await fetchRoutingDashboard(baseUrl, workspaceId, token);
    expect(routing.dashboard.totalDecisions).toBe(0);
    await triggerSyntheticProbes(baseUrl, workspaceId, token);
    const integrity = await fetchIntegrityDashboard(baseUrl, workspaceId, token);
    expect(integrity.dashboard.journeySummary.total).toBeGreaterThanOrEqual(35);

    // 4. APEX Briefing, Integrations Health & Revenue Offers
    const briefing = await fetchApexBriefing(baseUrl, workspaceId, token, "es");
    expect(briefing.briefing.language).toBe("es");
    const intHealth = await fetchIntegrationsHealth(baseUrl, token);
    expect(intHealth.integrations.length).toBeGreaterThanOrEqual(7);
    const offers = await fetchRevenueOffers(baseUrl, workspaceId, token);
    expect(Array.isArray(offers.offers)).toBe(true);
    await registerDraftRevenueProduct(baseUrl, token, { workspaceId, code: "WEB-SANDBOX-PRODUCT", name: "Synthetic web product", priceCents: 1000 });
    const productRevenue = await fetchProductRevenuePortfolio(baseUrl, workspaceId, token);
    expect(productRevenue.portfolio.products.find(p => p.code === "WEB-SANDBOX-PRODUCT")).toMatchObject({ checkoutEnabled: false, collectedRevenueCents: 0, liveExecutionAuthorized: false });

    // 5. Governed 5-Authority Protocol & Jarvis Command
    const proto = await runGovernedProtocolCheck(baseUrl, workspaceId, token);
    expect(proto.envelope.status).toBe("completed");
    expect(proto.envelope.sentinelVerified).toBe(true);
    const jarvis = await sendJarvisCommand(baseUrl, workspaceId, "/reconcile-finance", token);
    expect(jarvis.result.intent).toBe("SKILL_FACTORY_COMMAND");

    // 6. Skill Factory: Dashboard, Templates, Auto-Build, Schedules & Emergency Pause
    const sfDash = await fetchSkillFactoryDashboard(baseUrl, workspaceId, token);
    expect(sfDash.dashboard.totalSkillPackages).toBe(0);
    const templates = await fetchSkillTemplates(baseUrl, token);
    expect(templates.templates.length).toBeGreaterThanOrEqual(10);
    const built = await autoBuildSkillFromRequest(
      baseUrl,
      workspaceId,
      "Generate weekly client margin review",
      "finance",
      token,
    );
    expect(built.built.lifecycleState).toBe("CERTIFIED");
    const schedRun = await runDueSkillSchedules(baseUrl, workspaceId, token);
    expect(schedRun.run.dueFound).toBe(0);
    const paused = await emergencyPauseWorkspaceSkills(baseUrl, workspaceId, "Web E2E pause test", token);
    expect(paused.paused.workspaceId).toBe(workspaceId);

    // 7. Render Native Cloud Readiness & Workflow Catalog
    const renderReady = await fetchRenderReadiness(baseUrl, token);
    expect(renderReady.platform).toBe("render");
    expect(renderReady.n8nRuntimeDependency).toBe(false);
    const wfCatalog = await fetchWorkflowCatalog(baseUrl, token);
    expect(wfCatalog.n8nDependencyRemoved).toBe(true);
    expect(wfCatalog.totalWorkflows).toBeGreaterThanOrEqual(20);

    // 8. Autonomous Client Acquisition Dashboard & Section 60 Voice Command
    const acq = await fetchAcquisitionDashboard(baseUrl, workspaceId, token);
    expect(acq.dashboard.unitEconomics.cacStatus).toBe("undefined_zero_paying_customers");
    const voiceAcq = await sendJarvisCommand(
      baseUrl,
      workspaceId,
      "APEX, find the most promising beauty brands for Trinity",
      token,
    );
    expect(voiceAcq.result.intent).toBe("COMMERCIAL_ACQUISITION_COMMAND");

    // 9. Prospect Upsert Deduplication + Live SSE Execution Stream (GET /v1/events/stream)
    const p1 = await upsertProspectBusiness(
      baseUrl,
      {
        workspaceId,
        businessName: "Casa Verde Skincare",
        domain: "https://www.CasaVerde.co/",
        marketCategory: "beauty_cosmetics",
        sourceProvenance: "verified_directory",
      },
      token,
    );
    expect(p1.prospect.canonicalDomain).toBe("casaverde.co");
    expect(p1.prospect.deduplicated).toBe(false);

    const sse = await fetchRealtimeEventStreamSnapshot(baseUrl, workspaceId, token);
    expect(sse.contentType).toContain("text/event-stream");
    expect(sse.rawSsePayload).toContain("event: prospect.discovered");
    expect(sse.rawSsePayload).toContain("event: heartbeat");

    // 10. Part 18 Web Client Wiring: Platform Capabilities, Knowledge OS, GHL Matrix, 21 Schedules & YouTube Plan
    const platCaps = await fetchPlatformCapabilityRegistry(baseUrl, workspaceId, token);
    expect(platCaps.capabilities.some((c) => c.capabilityId === "core.supabase.schema_rls")).toBe(true);

    const knowledge = await explainWorkspaceKnowledge(baseUrl, workspaceId, "Casa Verde", token);
    expect(knowledge.explanation.query).toBe("Casa Verde");

    const ghlCaps = await fetchGhlCapabilityMatrix(baseUrl, token);
    expect(ghlCaps.capabilities.some((c) => c.capability === "contacts.upsert")).toBe(true);

    const schedCatalog = await fetchAutonomousScheduleCatalog(baseUrl, token);
    expect(schedCatalog.timezone).toBe("America/Bogota");
    expect(schedCatalog.totalSchedules).toBe(21);

    const ytPlan = await createYouTubeProductionPlan(
      baseUrl,
      {
        workspaceId,
        channelHandle: "@trinitystudio",
        format: "original_ranking_editorial",
        topic: "Top 3 Original Brand Films",
        licenseType: "original_trinity",
      },
      token,
    );
    // Section 18: without asset-level rightsEvidence, rightsValidated MUST remain false
    expect(ytPlan.plan.rightsValidated).toBe(false);
    expect(ytPlan.plan.revenueStatus).toBe("forecast_only_unverified");

    // 11. Milestone 30 Skill Factory Web Client Wiring: Export, $0 Isolated Test Lab & Dependency Impact
    const exported = await exportSkillPackage(baseUrl, workspaceId, built.built.skillId, token);
    expect(exported.package.skillMarkdown).toContain("---");

    const lab = await runSkillTestLabFixtures(
      baseUrl,
      {
        workspaceId,
        skillKey: built.built.skillId,
        fixtures: [{ name: "web-dry-run", input: { period: "weekly" }, expectedKeys: ["skillKey", "period"] }],
      },
      token,
    );
    expect(lab.report.externalSideEffectsBlocked).toBe(true);
    expect(lab.report.actualCostCents).toBe(0);
    expect(lab.report.passedCases).toBe(1);

    const depImpact = await analyzeSkillDependencyImpact(baseUrl, workspaceId, "knowledge.search", token);
    expect(depImpact.impact.changedCapabilityId).toBe("knowledge.search");

    // 12. Part II Unified Commercial OS Web Client Wiring: Universal Inbox & Global Search
    const inbox = await fetchUniversalInbox(baseUrl, workspaceId, token);
    expect(Array.isArray(inbox.conversations)).toBe(true);

    const search = await runGlobalSearch(baseUrl, workspaceId, "trinity", token);
    expect(search.results.workspaceId).toBe(workspaceId);

    // 13. Milestone 40 Autonomous Company OS Web Client Wiring: Trace Analysis, Agentic Commerce & Creative Taste
    const traceAnalysis = await fetchTraceIntelligenceAnalysis(baseUrl, workspaceId, token);
    expect(traceAnalysis.analysis.workspaceId).toBe(workspaceId);

    const agenticCatalog = await fetchAgenticCommerceCatalog(baseUrl, workspaceId, token);
    expect(agenticCatalog.catalog.catalogSchemaVersion).toBe("1.0.0");

    const tasteProfile = await fetchCreativeTasteProfile(baseUrl, workspaceId, "TrinityCinema", token);
    expect(tasteProfile.profile.brandProfile).toBe("TrinityCinema");

    const incidents = await fetchCorrelatedIncidents(baseUrl, workspaceId, token);
    expect(incidents.incidents.workspaceId).toBe(workspaceId);

    const securityPosture = await fetchSecurityPosture(baseUrl, workspaceId, token);
    expect(securityPosture.posture.constitutionalGuards.prepaidOnlyDailyCeilingCents).toBe(500);

    // 14. Milestone 54 White-Label AI Design Showroom Web Client E2E Wiring
    const showroomCatalog = await fetchShowroomCatalog(baseUrl, workspaceId, "atome_design", token);
    expect(showroomCatalog.catalog.length).toBeGreaterThan(0);

    const roomAnalysis = await analyzeShowroomRoom(
      baseUrl,
      { workspaceId, currentRoom: "Sala", notes: "Minimalista con luz clara", hasPhoto: true },
      token,
    );
    expect(roomAnalysis.analysis.detectedStyle).toBe("Minimalista");

    const showroomRec = await recommendShowroomLayout(
      baseUrl,
      {
        workspaceId,
        brandPreset: "atome_design",
        roomCategory: "Sala",
        style: "Orgánico moderno",
        conceptTier: "Equilibrio",
        budgetAmount: 4200,
        strictBudget: true,
      },
      token,
    );
    expect(showroomRec.recommendation.withinBudget).toBe(true);
    expect(showroomRec.recommendation.recommendedItems.length).toBeGreaterThanOrEqual(1);

    const savedShowroom = await saveShowroomSession(
      baseUrl,
      {
        workspaceId,
        brandPreset: "atome_design",
        style: "Orgánico moderno",
        paletteIndex: 0,
        budgetAmount: 4200,
        strictBudget: true,
        conceptTier: "Equilibrio",
        rooms: [{ id: "main-room", category: "Sala" }],
        items: showroomRec.recommendation.recommendedItems.map((it) => ({
          id: it.id,
          roomId: "main-room",
          quantity: 1,
          selected: true,
        })),
      },
      token,
    );
    expect(savedShowroom.session.revision).toBe(1);

    const showroomShare = await createShowroomShareQr(
      baseUrl,
      { workspaceId, sessionId: savedShowroom.session.id, ttlHours: 72 },
      token,
    );
    expect(showroomShare.share.readOnly).toBe(true);

    const showroomLead = await convertShowroomToLeadAndOrder(
      baseUrl,
      {
        workspaceId,
        sessionId: savedShowroom.session.id,
        customerName: "Valeria Gómez",
        customerEmail: "valeria@example.com",
        consentGranted: true,
      },
      token,
    );
    expect(showroomLead.conversion.status).toBe("lead_captured");
  });
});
