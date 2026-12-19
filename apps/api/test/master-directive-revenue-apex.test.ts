import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const WORKER_SECRET = "test-worker-authentication-fixture-32chars";
const TEST_SECRET = "test-secret-for-trinity-rebirth-master-directive-32chars";

describe("Master Directive — Revenue Intelligence, High-Ticket Sales, LEX Handoff & APEX Briefing", () => {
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

  it("verifies Offer Registry, Opportunity Ranking, Consent-Aware Sales Pipeline, LEX PII Guard, and Bilingual APEX Briefing", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET, INTERNAL_WORKER_SECRET: WORKER_SECRET, APEX_EXTERNAL_PLANNING_WORKSPACE_SLUG: "trinity-hq-master" }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const token = app.services.auth.signToken("owner-daniela");
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "trinity-hq-master", name: "TRINITY HQ" }),
    });
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // 1. Register verified commercial offer (WOW Reel)
    const offerRes = await fetch(`${baseUrl}/v1/revenue/offers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        offerCode: "WOW_REEL",
        name: "WOW Reel Luxury Launch Package",
        category: "high_ticket_service",
        activePriceCents: 150000,
        estimatedMarginBps: 8500,
        turnaroundDays: 5,
        deliverables: ["30s cinematic commercial reel", "3 vertical cutdowns", "Brand visual bible"],
      }),
    });
    expect(offerRes.status).toBe(201);
    const offerId = ((await offerRes.json()) as { offer: { id: string } }).offer.id;

    // 2. Evaluate compliant vs. non-compliant opportunities -> non-compliant rejected & ranked last
    const oppGood = await fetch(`${baseUrl}/v1/revenue/opportunities`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        title: "Luxury Boutique AI Content Engine Retainer",
        category: "high_ticket_creative",
        estimatedRevenueCents: 500000,
        expectedMarginBps: 8000,
        startupCostCents: 5000,
        timeToFirstSaleDays: 7,
        riskScore: 2,
        complianceVerified: true,
        evidenceSummary: "Validated demand across 12 local luxury brands",
      }),
    });
    expect(oppGood.status).toBe(201);

    const oppBad = await fetch(`${baseUrl}/v1/revenue/opportunities`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        title: "Unverified Cold Spam Blast",
        category: "spam",
        estimatedRevenueCents: 900000,
        expectedMarginBps: 9000,
        startupCostCents: 0,
        timeToFirstSaleDays: 1,
        riskScore: 9,
        complianceVerified: false,
        evidenceSummary: "Violates platform consent rules",
      }),
    });
    expect(oppBad.status).toBe(201);
    expect(((await oppBad.json()) as { opportunity: { status: string } }).opportunity.status).toBe(
      "rejected",
    );

    const rankedRes = await fetch(`${baseUrl}/v1/revenue/opportunities?workspaceId=${workspaceId}`, {
      headers,
    });
    const ranked = (await rankedRes.json()) as { opportunities: Array<{ title: string }> };
    expect(ranked.opportunities[0]?.title).toBe("Luxury Boutique AI Content Engine Retainer");

    // 3. Consent-aware high-ticket lead & proposal anchored to verified offer price
    const leadNoConsentRes = await fetch(`${baseUrl}/v1/revenue/leads`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        companyName: "Atelier Lumiere",
        contactName: "Camila R.",
        contactChannel: "instagram",
        contactHandle: "@atelierlumiere",
        qualificationScore: 88,
        consentVerified: false,
      }),
    });
    expect(leadNoConsentRes.status).toBe(201);
    const leadId = ((await leadNoConsentRes.json()) as { lead: { id: string } }).lead.id;

    // Outreach without consent strictly blocked (403)
    const blockedContact = await fetch(`${baseUrl}/v1/revenue/leads/advance`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, leadId, nextStage: "contacted" }),
    });
    expect(blockedContact.status).toBe(403);

    // Prepare proposal anchored to verified offer price (150000¢)
    const propRes = await fetch(`${baseUrl}/v1/revenue/proposals`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        leadId,
        offerId,
        proposalSummary: "Custom WOW Reel campaign for summer capsule launch",
      }),
    });
    expect(propRes.status).toBe(201);
    expect(
      ((await propRes.json()) as { proposal: { quotedPriceCents: number } }).proposal
        .quotedPriceCents,
    ).toBe(150000);

    // 4. LEX Supreme Colombia sanitized executive handoff boundary (blocks PII!)
    const lexLeakRes = await fetch(`${baseUrl}/v1/apex/lex-handoffs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        anonymousMatterRef: "LEX-2026-009",
        status: "urgent_filing",
        urgency: "critical",
        requiredAction: "Contact client@example.com about cédula 10203040",
        estimatedMinutes: 30,
        confidenceLevel: 0.95,
      }),
    });
    expect(lexLeakRes.status).toBe(403);

    const lexOkRes = await fetch(`${baseUrl}/v1/apex/lex-handoffs`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        anonymousMatterRef: "LEX-2026-009",
        status: "deadline_approaching",
        urgency: "critical",
        verifiedDeadline: "2026-12-22T17:00:00.000Z",
        requiredAction: "Approve protective procedural filing window",
        estimatedMinutes: 25,
        confidenceLevel: 0.96,
      }),
    });
    expect(lexOkRes.status).toBe(201);

    // 5. Bilingual APEX Morning Briefing (Spanish default + English)
    const briefEsRes = await fetch(
      `${baseUrl}/v1/apex/briefing?workspaceId=${workspaceId}&type=morning&lang=es`,
      { headers },
    );
    expect(briefEsRes.status).toBe(200);
    const briefEs = (await briefEsRes.json()) as {
      briefing: {
        language: string;
        executiveSummary: string;
        verifiedFinancials: { collectedRevenueCents: number };
        commercialPipeline: { activeOffers: number; topOpportunityTitle: string; qualifiedLeadsCount: number };
        lexSanitizedUrgentHandoffs: Array<{ anonymousMatterRef: string }>;
      };
    };
    expect(briefEs.briefing.language).toBe("es");
    expect(briefEs.briefing.executiveSummary).toContain("Ingresos verificados: $0.00");
    expect(briefEs.briefing.verifiedFinancials.collectedRevenueCents).toBe(0);
    expect(briefEs.briefing.commercialPipeline.activeOffers).toBe(1);
    expect(briefEs.briefing.commercialPipeline.topOpportunityTitle).toBe(
      "Luxury Boutique AI Content Engine Retainer",
    );
    expect(briefEs.briefing.commercialPipeline.qualifiedLeadsCount).toBe(1);
    expect(briefEs.briefing.lexSanitizedUrgentHandoffs[0]?.anonymousMatterRef).toBe("LEX-2026-009");

    // 6. Master Directive Section 2 natural commands via /v1/jarvis/command
    const cmdBrief = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        command: "APEX, what is the most important thing I need to do today?",
      }),
    });
    expect(((await cmdBrief.json()) as { result: { intent: string } }).result.intent).toBe(
      "EXECUTIVE_BRIEFING",
    );

    const cmdMoney = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, command: "APEX, generate money." }),
    });
    const command = (await cmdMoney.json()) as { result: { intent: string; data: { jobId: string; jobStatus: string } } };
    expect(command.result.intent).toBe("MISSION_PLANNING_QUEUED");
    expect(command.result.data.jobStatus).toBe("pending");
    const job = await app.services.nexus.getJob(workspaceId, command.result.data.jobId);
    expect(job.jobType).toBe("apex.reasoning_plan");
    expect(job.estimatedCostCents).toBe(0);
    const lease = await app.services.nexus.leaseSpecificJob(workspaceId, job.id, "fixture-worker");
    expect(lease?.status).toBe("leased");
    const body = JSON.stringify({ workspaceId, jobId: job.id, workerId: "fixture-worker" });
    const requestPlan = (auth: string) => fetch(`${baseUrl}/v1/internal/apex/plan`, {
      method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body,
    });
    expect((await requestPlan("Bearer wrong")).status).toBe(401);
    expect((await requestPlan(`Bearer ${WORKER_SECRET}`)).status).toBe(503);
    let called = 0;
    app.services.modelGateway.registerAdapter({
      provider: "omniroute",
      healthCheck: async () => ({ healthy: true }),
      listVerifiedModels: () => [
        {
          provider: "omniroute",
          modelId: "fixture-model",
          tier: "reasoning",
          supportsTools: false,
          supportsStructuredOutput: false,
          maxCostCentsPerCall: 0,
          catalogueVerified: true,
          freeOnly: true,
        },
        {
          provider: "omniroute",
          modelId: "fixture-routine-model",
          tier: "routine",
          supportsTools: false,
          supportsStructuredOutput: false,
          maxCostCentsPerCall: 0,
          catalogueVerified: true,
          freeOnly: true,
        },
      ],
      invoke: async () => { throw new Error("Paid or ungoverned fixture invocation"); },
      invokeFree: async req => { called++; if (req.modelId === "fixture-model") expect(req.prompt).toContain("generate money");
        return { text: "Review the verified offer, prepare a proposal, and request owner approval.", actualCostCents: 0 }; },
    });
    const planned = await requestPlan(`Bearer ${WORKER_SECRET}`);
    expect(planned.status).toBe(200);
    expect(await planned.json()).toMatchObject({ status: "plan_ready_for_owner_review", externalActionsExecuted: false, actualCostCents: 0 });
    expect(called).toBe(1);
    expect((await requestPlan(`Bearer ${WORKER_SECRET}`)).status).toBe(409);
    expect(called).toBe(1);

    const optimizerPlan = await app.services.modelGateway.planOptimized({
      workspaceId,
      tier: "routine",
      maxCostCents: 0,
      maxOutputTokens: 64,
      prompt: "Summarize this public example.",
      allowFree: true,
      allowPaidFallback: false,
    });
    expect(optimizerPlan.model.modelId).toBe("fixture-routine-model");

    vi.spyOn(app.services.agentManager.cache, "put").mockRejectedValueOnce(
      new Error("synthetic cache persistence failure"),
    );
    const optimizerExecution = await fetch(`${baseUrl}/v1/ai-optimizer/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        idempotencyKey: "optimizer-cache-write-failure",
        tier: "routine",
        taskKind: "summary",
        prompt: "Summarize this public example.",
        maxOutputTokens: 64,
        maxCostCents: 0,
        allowPaidFallback: false,
        privacyTier: "public",
        authorizeExternalProcessing: true,
        cacheable: true,
      }),
    });
    expect(optimizerExecution.status).toBe(200);
    expect(await optimizerExecution.json()).toMatchObject({
      provider: "omniroute",
      actualCostCents: 0,
      cacheHit: false,
      cacheStored: false,
      cacheWriteErrorCode: "CACHE_WRITE_FAILED",
    });
    expect(called).toBe(2);

    const ownerSession = await fetch(`${baseUrl}/v1/auth/owner-session?workspaceId=${workspaceId}`, { headers });
    expect(ownerSession.status).toBe(200);
    expect(await ownerSession.json()).toMatchObject({ userId: "owner-daniela", workspace: { id: workspaceId } });
    const outsider = await fetch(`${baseUrl}/v1/auth/owner-session?workspaceId=${workspaceId}`,
      { headers: { Authorization: `Bearer ${app.services.auth.signToken("unrelated")}` } });
    expect(outsider.status).toBe(403);

    const cmdEvidence = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, command: "APEX, show me the evidence." }),
    });
    expect(((await cmdEvidence.json()) as { result: { intent: string } }).result.intent).toBe(
      "QUERY_SYSTEM_EVIDENCE",
    );

    // 7. Continuous Learning & Champion-vs-Challenger Experiments (Section 7)
    const blockedLearn = await fetch(`${baseUrl}/v1/learning/records`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        sourceDomain: "profitability",
        outcome: "failure",
        observation: "Hit $5/day cap",
        lessonLearned: "Need higher budget",
        proposedAction: "Auto-raise daily cap to $50",
        touchesGovernanceOrFinance: true,
        evidenceRef: "fin-cap-event-1",
      }),
    });
    expect(blockedLearn.status).toBe(403);

    const okLearn = await fetch(`${baseUrl}/v1/learning/records`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        sourceDomain: "content",
        outcome: "success",
        observation: "3s product-hero hook achieved 68% retention",
        lessonLearned: "Open reels with physical product motion",
        proposedAction: "Promote hook template to reusable skill",
        touchesGovernanceOrFinance: false,
        evidenceRef: "reel-analytics-001",
      }),
    });
    expect(okLearn.status).toBe(201);
    expect(((await okLearn.json()) as { record: { status: string } }).record.status).toBe(
      "skill_proposed",
    );

    const expRes = await fetch(`${baseUrl}/v1/learning/experiments`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        name: "Reel Hook A/B",
        domain: "content",
        championRef: "hook-v1",
        challengerRef: "hook-v2",
        metricName: "3s_retention_rate",
      }),
    });
    expect(expRes.status).toBe(201);
    const experimentId = ((await expRes.json()) as { experiment: { id: string } }).experiment.id;

    const evalRes = await fetch(`${baseUrl}/v1/learning/experiments/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        experimentId,
        championScore: 0.42,
        challengerScore: 0.64,
        sampleSize: 40,
      }),
    });
    expect(evalRes.status).toBe(200);
    expect(
      ((await evalRes.json()) as { evaluation: { winner: string } }).evaluation.winner,
    ).toBe("challenger");
  });
});
