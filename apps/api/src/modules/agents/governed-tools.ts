import { createHash } from "node:crypto";
import { z } from "zod";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError } from "../../errors/app-error.js";
import type { ApexExecutiveEngine } from "../apex/apex-executive-engine.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { ScopedMemoryService } from "../memory/memory-service.js";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import {
  CANONICAL_COMMERCIAL_STAGES, type ClientAcquisitionFactory,
  type CommercialPipelineStage,
} from "../revenue/acquisition-factory.js";
import type { CinemaService } from "../cinema/cinema-service.js";
import type { GhlSyncRegistryService } from "../integrations/ghl-sync-registry.js";
import type { ApifyHttpAdapter } from "../integrations/external-adapters.js";
import type { SkillFactoryEngine } from "../skills/skill-factory.js";
import type { GovernedToolSpec, ToolGateway } from "../tools/tool-gateway.js";

/**
 * Canonical governed-tool registration (B-001). Registers every tool the
 * CORE agent manifests allowlist, backed by real services. Tools whose
 * backing service is not supplied stay unregistered and the runtime reports
 * them as blocked — never fake-executed. Idempotent: already-registered
 * toolIds are skipped so app composition can migrate incrementally.
 */
export interface GovernedToolDeps {
  db: DatabaseClient;
  memory: ScopedMemoryService;
  nexus: NexusOrchestrator;
  apex?: ApexExecutiveEngine;
  commerce?: CommerceAndFinancialLedger;
  financial?: FinancialGovernor;
  /** Commercial department backings (B-001). Absent = tool stays
   * unregistered and runtime readiness reports it blocked. */
  acquisition?: ClientAcquisitionFactory;
  cinema?: CinemaService;
  ghlSync?: GhlSyncRegistryService;
  apify?: ApifyHttpAdapter;
  skillFactory?: SkillFactoryEngine;
}

export function registerGovernedTools(
  tools: ToolGateway,
  deps: GovernedToolDeps,
): { registered: string[]; skipped: string[] } {
  const registered: string[] = [];
  const skipped: string[] = [];
  const add = <TInput, TOutput>(spec: GovernedToolSpec<TInput, TOutput>) => {
    if (tools.hasTool(spec.toolId)) { skipped.push(spec.toolId); return; }
    tools.register(spec);
    registered.push(spec.toolId);
  };

  add({
    toolId: "memory.query",
    description: "Memory retrieval (local deterministic embedding, labeled)",
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(50).optional(), publicOnly: z.boolean().optional() }),
    outputSchema: z.object({ results: z.array(z.object({
      id: z.string(), content: z.string(), score: z.number(), retrievalMode: z.string() })) }),
    execute: async (input, ctx) => {
      if (input.publicOnly) {
        const records = await deps.memory.queryWorkspaceMemories({ workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, limit: 500 });
        const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
        const matches = records.filter(r => r.sensitivity === "public").map(r => ({
          id: r.id, content: r.content, score: terms.filter(t => r.content.toLowerCase().includes(t)).length / terms.length,
          retrievalMode: "public_lexical",
        })).filter(r => r.score > 0).sort((a,b) => b.score-a.score).slice(0,input.limit ?? 10);
        return { output: { results: matches }, actualCostCents: 0 };
      }
      const results = await deps.memory.semanticRetrieve({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
        query: input.query, limit: input.limit ?? 10,
        allowLocalEmbedding: true, allowLexicalFallback: true,
      });
      return { output: { results: results.map((r) => ({
        id: r.record.id, content: r.record.content, score: r.score,
        retrievalMode: r.retrievalMode })) }, actualCostCents: 0 };
    },
  });

  add({
    toolId: "memory.store", description: "Store scoped memory (approval-gated)",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
    inputSchema: z.object({
      content: z.string().min(1),
      category: z.enum(["executive", "personal", "business", "project", "episodic",
        "semantic", "procedural", "creative", "technical", "commercial", "financial"])
        .default("semantic"),
    }),
    outputSchema: z.object({ id: z.string() }),
    execute: async (input, ctx) => {
      const record = await deps.memory.store({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
        category: (input.category ?? "semantic") as never,
        // Agent-asserted content is a hypothesis until verified, not a fact.
        epistemicType: "hypothesis",
        provenance: `agent_tool:${ctx.idempotencyKey}`, confidence: 0.6,
        sensitivity: "internal", content: input.content,
      });
      return { output: { id: record.id }, actualCostCents: 0 };
    },
  });

  add({
    toolId: "nexus.job.submit", description: "Submit bounded NEXUS job (approval-gated execution)",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
    inputSchema: z.object({ jobType: z.string().min(1), payload: z.record(z.string(), z.unknown()).default({}) }),
    outputSchema: z.object({ jobId: z.string(), status: z.string() }),
    execute: async (input, ctx) => {
      const job = await deps.nexus.submitJob({
        workspaceId: ctx.workspaceId, jobType: input.jobType,
        idempotencyKey: ctx.idempotencyKey, payload: input.payload ?? {},
        estimatedCostCents: 0,
      });
      return { output: { jobId: job.id, status: job.status }, actualCostCents: 0 };
    },
  });

  add({
    toolId: "nexus.job.lease", description: "Lease next pending NEXUS job for a worker",
    requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ workerId: z.string().min(1), leaseSeconds: z.number().int().min(10).max(3600).default(60) }),
    outputSchema: z.object({ leased: z.boolean(), jobId: z.string().nullable(), jobType: z.string().nullable() }),
    execute: async (input, ctx) => {
      const job = await deps.nexus.leaseNextJob(
        ctx.workspaceId, input.workerId, input.leaseSeconds ?? 60);
      return { output: { leased: job !== null, jobId: job?.id ?? null, jobType: job?.jobType ?? null },
        actualCostCents: 0 };
    },
  });

  add({
    toolId: "nexus.heartbeat.record", description: "Record worker heartbeat",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ workerId: z.string().min(1) }),
    outputSchema: z.object({ recorded: z.boolean(), workerId: z.string() }),
    execute: async (input, ctx) => {
      await deps.nexus.recordHeartbeat({
        workerId: input.workerId, workspaceId: ctx.workspaceId, status: "healthy",
      });
      return { output: { recorded: true, workerId: input.workerId }, actualCostCents: 0 };
    },
  });

  add({
    toolId: "mission.propose", description: "Propose mission as NEXUS job (no execution)",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ title: z.string().min(1), rationale: z.string().default("") }),
    outputSchema: z.object({ jobId: z.string(), status: z.string() }),
    execute: async (input, ctx) => {
      const job = await deps.nexus.submitJob({
        workspaceId: ctx.workspaceId, jobType: "apex.morning_briefing",
        idempotencyKey: ctx.idempotencyKey,
        payload: { proposedMission: input.title, rationale: input.rationale ?? "" },
        estimatedCostCents: 0,
      });
      return { output: { jobId: job.id, status: "proposed_not_executed" }, actualCostCents: 0 };
    },
  });

  add({
    toolId: "project.plan",
    description: "Deterministic bounded project plan draft (no execution, no fabricated estimates)",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({
      objective: z.string().min(1),
      deliverables: z.array(z.string().min(1)).min(1).max(20),
      budgetCapCents: z.number().int().min(0).max(500),
    }),
    outputSchema: z.object({
      status: z.string(), objective: z.string(),
      tasks: z.array(z.object({ taskId: z.string(), title: z.string(), dependsOn: z.array(z.string()) })),
      budgetCapCents: z.number(), stopConditions: z.array(z.string()),
    }),
    execute: async (input) => ({
      output: {
        status: "plan_draft_requires_owner_approval_to_execute",
        objective: input.objective,
        tasks: input.deliverables.map((title, i) => ({
          taskId: `task-${i + 1}`, title,
          dependsOn: i === 0 ? [] : [`task-${i}`],
        })),
        budgetCapCents: input.budgetCapCents,
        stopConditions: ["budget ceiling reached", "owner approval missing for external actions",
          "SENTINEL gate failure"],
      },
      actualCostCents: 0,
    }),
  });

  add({
    toolId: "sentinel.inspect",
    description: "Prepare evidence hash (not independent certification)",
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
    inputSchema: z.object({ targetRef: z.string().min(1) }),
    outputSchema: z.object({ status: z.string(), targetRef: z.string(), evidenceSha256: z.string() }),
    execute: async (input, ctx) => {
      const evidenceSha256 = createHash("sha256")
        .update(JSON.stringify({ targetRef: input.targetRef, workspaceId: ctx.workspaceId,
          idempotencyKey: ctx.idempotencyKey })).digest("hex");
      const job = await deps.nexus.submitJob({
        workspaceId: ctx.workspaceId, jobType: "sentinel.integrity_audit",
        idempotencyKey: ctx.idempotencyKey,
        payload: { targetRef: input.targetRef, evidenceSha256 },
        estimatedCostCents: 0,
      });
      return { output: { status: `queued:${job.id}:requires_independent_sentinel`,
        targetRef: input.targetRef, evidenceSha256 }, actualCostCents: 0 };
    },
  });

  add({
    toolId: "audit.read", description: "Read recent workspace audit log entries",
    requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ limit: z.number().int().min(1).max(100).default(25) }),
    outputSchema: z.object({ entries: z.array(z.object({
      action: z.string(), outcome: z.string(), createdAt: z.string() })) }),
    execute: async (input, ctx) => {
      const res = await deps.db.query<{ action: string; outcome: string; created_at: string }>(
        `SELECT action, outcome, created_at FROM audit_logs
         WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [ctx.workspaceId, input.limit ?? 25]);
      return { output: { entries: res.rows.map((r) => ({
        action: r.action, outcome: r.outcome, createdAt: r.created_at })) },
        actualCostCents: 0 };
    },
  });

  add({
    toolId: "asset.verify",
    description: "Verify private asset exists with recorded SHA-256 (metadata check, not content re-hash)",
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ assetId: z.string().min(1), expectedSha256: z.string().optional() }),
    outputSchema: z.object({ found: z.boolean(), sha256Matches: z.boolean().nullable(),
      byteSize: z.number().nullable() }),
    execute: async (input, ctx) => {
      const res = await deps.db.query<{ sha256_checksum: string; byte_size: number | string }>(
        `SELECT sha256_checksum, byte_size FROM private_assets
         WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
        [input.assetId, ctx.workspaceId]);
      const row = res.rows[0];
      if (!row) return { output: { found: false, sha256Matches: null, byteSize: null }, actualCostCents: 0 };
      return { output: { found: true,
        sha256Matches: input.expectedSha256 ? row.sha256_checksum === input.expectedSha256 : null,
        byteSize: Number(row.byte_size) }, actualCostCents: 0 };
    },
  });

  if (deps.apex) {
    const apex = deps.apex;
    add({
      toolId: "briefing.prepare", description: "APEX briefing from real state",
      requiredRole: "owner", estimatedMaxCostCents: 0, requiresApproval: false,
      inputSchema: z.object({ briefingType: z.enum(["morning", "end_of_day"]).default("morning") }),
      outputSchema: z.object({ executiveSummary: z.string(), alerts: z.number() }),
      execute: async (input, ctx) => {
        const briefing = await apex.generateBriefing({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
          briefingType: input.briefingType ?? "morning",
        });
        return { output: { executiveSummary: briefing.executiveSummary,
          alerts: briefing.alerts.length }, actualCostCents: 0 };
      },
    });
  } else skipped.push("briefing.prepare");

  if (deps.commerce) {
    const commerce = deps.commerce;
    add({
      toolId: "finance.pnl.compute", description: "Verified P&L from ledger",
      requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
      inputSchema: z.object({}),
      outputSchema: z.object({ collectedRevenueCents: z.number(), netProfitCents: z.number() }),
      execute: async (_input, ctx) => {
        const pnl = await commerce.computeVerifiedProfitLoss(ctx.workspaceId);
        return { output: { collectedRevenueCents: pnl.collectedRevenueCents,
          netProfitCents: pnl.netProfitCents }, actualCostCents: 0 };
      },
    });
  } else skipped.push("finance.pnl.compute");

  if (deps.financial) {
    const financial = deps.financial;
    add({
      toolId: "finance.policy.read", description: "Read budget policy (USD 5/day prepaid ceiling)",
      requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
      inputSchema: z.object({}),
      outputSchema: z.object({ configured: z.boolean(), dailyCapCents: z.number().nullable(),
        prepaidOnly: z.boolean().nullable() }),
      execute: async (_input, ctx) => {
        const policy = await financial.getPolicy(ctx.workspaceId);
        return { output: { configured: policy !== null,
          dailyCapCents: policy?.dailyCapCents ?? null,
          prepaidOnly: policy?.prepaidOnly ?? null }, actualCostCents: 0 };
      },
    });
    add({
      toolId: "finance.reconcile", description: "Reconcile reservations vs verified ledger (read-only)",
      requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: false,
      inputSchema: z.object({}),
      outputSchema: z.object({ heldCents: z.number(), settledCents: z.number(),
        staleHeldReservations: z.number(), dailyCeilingCents: z.number() }),
      execute: async (_input, ctx) => {
        const sum = async (sql: string) => {
          const res = await deps.db.query<{ c: number | string }>(sql, [ctx.workspaceId]);
          return Number(res.rows[0]?.c ?? 0);
        };
        return { output: {
          heldCents: await sum("SELECT COALESCE(SUM(reserved_cents),0) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='held'"),
          settledCents: await sum("SELECT COALESCE(SUM(COALESCE(settled_cents,0)),0) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='committed'"),
          staleHeldReservations: await sum("SELECT COUNT(*) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='held'"),
          dailyCeilingCents: 500,
        }, actualCostCents: 0 };
      },
    });
  } else skipped.push("finance.policy.read", "finance.reconcile");

  registerCommercialTools(add, deps, skipped);
  return { registered, skipped };
}

type Clean<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] }
  & { [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined> };
function clean<T extends Record<string, unknown>>(o: T): Clean<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Clean<T>;
}

type AddTool = <TInput, TOutput>(spec: GovernedToolSpec<TInput, TOutput>) => void;

const scoreInput = z.object({
  verifiedNeed: z.number().min(0).max(100), serviceFit: z.number().min(0).max(100),
  buyingSignals: z.number().min(0).max(100), expectedMargin: z.number().min(0).max(100),
  deliverability: z.number().min(0).max(100), repeatPotential: z.number().min(0).max(100),
  productionFeasibility: z.number().min(0).max(100),
  hardDisqualifier: z.string().min(1).optional(),
});
const rubricInput = z.object({
  brandFidelity: z.number().min(0).max(100), productFidelity: z.number().min(0).max(100),
  visualCraftsmanship: z.number().min(0).max(100), commercialRelevance: z.number().min(0).max(100),
  originality: z.number().min(0).max(100), technicalIntegrity: z.number().min(0).max(100),
  accessibility: z.number().min(0).max(100), hardFailureReason: z.string().min(1).optional(),
});

/**
 * Commercial department tools (B-001 residual): every tool the 15 commercial
 * manifests allowlist, backed by the real acquisition/cinema/GHL/skill
 * services. Read/deterministic tools need no approval; every write,
 * external, or financial side effect is approval-gated (C-008) with a
 * declared risk level. Backing absent/unconfigured = unregistered/blocked,
 * never fake-executed.
 */
function registerCommercialTools(add: AddTool, deps: GovernedToolDeps, skipped: string[]): void {
  const acq = deps.acquisition;
  if (acq) {
    add({ toolId: "acquisition.markets", description: "Configured market profiles (read-only)",
      requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({}),
      outputSchema: z.object({ markets: z.array(z.object({ countryCode: z.string(), marketName: z.string() })) }),
      execute: async () => ({ output: { markets: acq.listMarketProfiles().map((m) => ({
        countryCode: m.countryCode, marketName: m.marketName })) }, actualCostCents: 0 }) });
    add({ toolId: "acquisition.pilot", description: "7-day pilot report from verified state (revenue USD 0 until verified sale)",
      requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({}),
      outputSchema: z.object({ pilotSucceeded: z.boolean(), verifiedRevenueCents: z.number(), honestStatus: z.string() }),
      execute: async (_i, ctx) => { const r = await acq.getSevenDayPilotReport(ctx.workspaceId, ctx.actorUserId);
        return { output: { pilotSucceeded: r.pilotSucceeded, verifiedRevenueCents: r.verifiedRevenueCents,
          honestStatus: r.honestStatus }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.unit-economics", description: "Verified unit economics (CAC null at zero customers)",
      requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({}),
      outputSchema: z.object({ verifiedCollectedRevenueCents: z.number(), payingCustomersCount: z.number(),
        cacCents: z.number().nullable(), cacStatus: z.string() }),
      execute: async (_i, ctx) => { const r = await acq.computeUnitEconomics(ctx.workspaceId, ctx.actorUserId);
        return { output: { verifiedCollectedRevenueCents: r.verifiedCollectedRevenueCents,
          payingCustomersCount: r.payingCustomersCount, cacCents: r.cacCents, cacStatus: r.cacStatus },
          actualCostCents: 0 }; } });
    add({ toolId: "acquisition.prospect.upsert", description: "Upsert prospect business (approval-gated write)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ businessName: z.string().min(1), domain: z.string().min(3),
        country: z.string().min(2).max(4).optional(), marketCategory: z.string().min(1),
        contactChannel: z.string().min(1).optional(), sourceProvenance: z.string().min(1) }),
      outputSchema: z.object({ id: z.string(), canonicalDomain: z.string(), deduplicated: z.boolean() }),
      execute: async (input, ctx) => ({ output: await acq.upsertProspectBusiness(clean({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input })), actualCostCents: 0 }) });
    add({ toolId: "acquisition.prospect.score", description: "Score/qualify prospect (approval-gated write)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ prospectId: z.string().min(1), scores: scoreInput }),
      outputSchema: z.object({ prospectId: z.string(), score: z.number(), tier: z.string(),
        disqualifierReason: z.string().nullable() }),
      execute: async (input, ctx) => ({ output: await acq.scoreAndQualifyProspect({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, prospectId: input.prospectId,
        scores: clean(input.scores) }), actualCostCents: 0 }) });
    add({ toolId: "acquisition.brand-pack", description: "Brand intelligence pack separating verified facts from hypotheses",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({ prospectId: z.string().min(1),
        verifiedProducts: z.array(z.string()).max(50), observedBrandColors: z.array(z.string()).max(20),
        verifiedFacts: z.array(z.string()).max(50), hypotheses: z.array(z.string()).max(50),
        assetAuthorizationStatus: z.enum(["authorized", "unverified", "prohibited"]),
        sourceReferences: z.array(z.string().min(1)).min(1).max(20) }),
      outputSchema: z.object({ packId: z.string(), prospectId: z.string(),
        useOriginalGenericConceptOnly: z.boolean(), sensitiveCategoryGuardActive: z.boolean() }),
      execute: async (input, ctx) => { const r = await acq.generateBrandIntelligencePack({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input });
        return { output: { packId: r.packId, prospectId: r.prospectId,
          useOriginalGenericConceptOnly: r.useOriginalGenericConceptOnly,
          sensitiveCategoryGuardActive: r.sensitiveCategoryGuardActive }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.business-case", description: "Cost-first business case (deterministic, no invented history)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({ estimatedSellingPriceCents: z.number().int().min(0).max(10000000),
        estimatedProductionCostCents: z.number().int().min(0).max(500),
        estimatedRevisionCostCents: z.number().int().min(0).max(500),
        researchCostCents: z.number().int().min(0).max(500),
        previewCostCents: z.number().int().min(0).max(500),
        communicationCostCents: z.number().int().min(0).max(500),
        historicalSalesCount: z.number().int().min(0),
        historicalWinRate: z.number().min(0).max(1).optional(),
        approvedLearningBudget: z.boolean().default(false) }),
      outputSchema: z.object({ recommendPreview: z.boolean(), probabilitySource: z.string(),
        expectedAcquisitionContributionCents: z.number(), rationale: z.string() }),
      execute: async (input) => { const r = acq.evaluateAcquisitionBusinessCase(clean({ ...input, approvedLearningBudget: input.approvedLearningBudget ?? false }));
        return { output: { recommendPreview: r.recommendPreview, probabilitySource: r.probabilitySource,
          expectedAcquisitionContributionCents: r.expectedAcquisitionContributionCents,
          rationale: r.rationale }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.preview.create", description: "Controlled private preview, Tier A only (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ prospectId: z.string().min(1),
        previewType: z.enum(["product_hero", "visual_campaign", "storyboard", "brand_diagnosis"]),
        estimatedCostCents: z.number().int().min(0).max(500),
        estimatedSaleContributionCents: z.number().int().min(0),
        conservativeSaleProbability: z.number().min(0).max(1),
        rubric: rubricInput, conceptSummary: z.string().min(1).max(2000) }),
      outputSchema: z.object({ previewId: z.string(), sentinelScore: z.number(),
        sentinelCertified: z.boolean(), privateAssetId: z.string().nullable() }),
      execute: async (input, ctx) => { const r = await acq.generateCreativePreview(clean({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input, rubric: clean(input.rubric) }));
        return { output: { previewId: r.previewId, sentinelScore: r.sentinelScore,
          sentinelCertified: r.sentinelCertified, privateAssetId: r.privateAssetId }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.eligibility.check", description: "Communication eligibility/suppression gate (read-only)",
      requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({ prospectId: z.string().min(1), proposedChannel: z.string().min(1),
        priorOutboundCount: z.number().int().min(0).max(100), hasAuthorizedBasis: z.boolean() }),
      outputSchema: z.object({ eligible: z.boolean(), blockedBySuppression: z.boolean(),
        reasons: z.array(z.string()) }),
      execute: async (input, ctx) => { const r = await acq.evaluateCommunicationEligibility({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input });
        return { output: { eligible: r.eligible, blockedBySuppression: r.blockedBySuppression,
          reasons: r.reasons }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.stage.transition", description: "Evidence-gated pipeline transition (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ prospectId: z.string().min(1),
        targetStage: z.enum(CANONICAL_COMMERCIAL_STAGES as unknown as [CommercialPipelineStage, ...CommercialPipelineStage[]]),
        evidenceNote: z.string().min(1), verifiedPaymentId: z.string().min(1).optional(),
        proposalId: z.string().min(1).optional() }),
      outputSchema: z.object({ prospectId: z.string(), previousStage: z.string(), newStage: z.string() }),
      execute: async (input, ctx) => ({ output: await acq.transitionProspectStage(clean({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input })), actualCostCents: 0 }) });
    add({ toolId: "acquisition.offer.recommend", description: "Margin-floor offer recommendation (deterministic)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({
        needType: z.enum(["single_video", "product_launch", "recurring_content", "ai_automation", "brand_relaunch"]),
        basePriceCents: z.number().int().positive(), requestedDiscountCents: z.number().int().min(0).default(0),
        directAiCostCents: z.number().int().min(0).default(0),
        allocatedLaborCents: z.number().int().min(0).default(0) }),
      outputSchema: z.object({ recommendedOfferCode: z.string(), netPriceCents: z.number(),
        contributionMarginBps: z.number() }),
      execute: async (input, ctx) => { const r = await acq.recommendOfferAndPrice({ workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
          needType: input.needType, basePriceCents: input.basePriceCents,
          requestedDiscountCents: input.requestedDiscountCents ?? 0,
          directAiCostCents: input.directAiCostCents ?? 0,
          allocatedLaborCents: input.allocatedLaborCents ?? 0 });
        return { output: { recommendedOfferCode: r.recommendedOfferCode, netPriceCents: r.netPriceCents,
          contributionMarginBps: r.contributionMarginBps }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.discovery.briefing", description: "Discovery-call briefing (read-only)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false, riskLevel: "read_only",
      inputSchema: z.object({ prospectId: z.string().min(1) }),
      outputSchema: z.object({ prospectId: z.string(), businessName: z.string(),
        qualificationTier: z.string(), discoveryChecklist: z.array(z.string()) }),
      execute: async (input, ctx) => { const r = await acq.prepareDiscoveryCallBriefing({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, prospectId: input.prospectId });
        return { output: { prospectId: r.prospectId, businessName: r.businessName,
          qualificationTier: r.qualificationTier, discoveryChecklist: r.discoveryChecklist },
          actualCostCents: 0 }; } });
    add({ toolId: "acquisition.response.classify", description: "Classify prospect response; opt-out suppresses immediately (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ prospectId: z.string().min(1), messageText: z.string().min(1).max(4000) }),
      outputSchema: z.object({ prospectId: z.string(), classification: z.string(), suppressed: z.boolean() }),
      execute: async (input, ctx) => { const r = await acq.classifyProspectResponse({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input });
        return { output: { prospectId: r.prospectId, classification: r.classification,
          suppressed: r.suppressed }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.delivery.manifest", description: "Delivery manifest for verified paid order (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "external_side_effect",
      inputSchema: z.object({ orderId: z.string().min(1),
        contractedDeliverables: z.array(z.string().min(1)).min(1).max(50),
        artifacts: z.array(z.object({ name: z.string().min(1), mimeType: z.string().min(1),
          content: z.string().max(100000), privatePath: z.string().min(1) })).min(1).max(50) }),
      outputSchema: z.object({ manifestId: z.string(), orderId: z.string(),
        contractCompletenessVerified: z.boolean() }),
      execute: async (input, ctx) => { const r = await acq.generateDeliveryManifest({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input });
        return { output: { manifestId: r.manifestId, orderId: r.orderId,
          contractCompletenessVerified: r.contractCompletenessVerified }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.feedback.record", description: "Record post-delivery feedback (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ orderId: z.string().min(1),
        satisfactionScore: z.number().int().min(1).max(5), feedbackText: z.string().min(1).max(2000),
        repeatOrderInterest: z.boolean(), testimonialAuthorized: z.boolean(),
        portfolioAuthorized: z.boolean() }),
      outputSchema: z.object({ feedbackId: z.string(), orderId: z.string() }),
      execute: async (input, ctx) => { const r = await acq.recordCustomerFeedback({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input });
        return { output: { feedbackId: r.feedbackId, orderId: r.orderId }, actualCostCents: 0 }; } });
    add({ toolId: "acquisition.portfolio.register", description: "Register portfolio item; client work needs customer authorization (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "external_side_effect",
      inputSchema: z.object({ title: z.string().min(1),
        ownershipType: z.enum(["speculative_demo", "authorized_client_work"]),
        deliverableType: z.string().min(1), customerAuthorizationVerified: z.boolean(),
        publishingRestrictions: z.string().optional(), verifiedEvidenceSummary: z.string().optional() }),
      outputSchema: z.object({ portfolioItemId: z.string(), publishingRestrictions: z.string() }),
      execute: async (input, ctx) => { const r = await acq.registerPortfolioItem(clean({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input }));
        return { output: { portfolioItemId: r.portfolioItemId,
          publishingRestrictions: r.publishingRestrictions }, actualCostCents: 0 }; } });
  } else {
    skipped.push("acquisition.markets", "acquisition.pilot", "acquisition.unit-economics",
      "acquisition.prospect.upsert", "acquisition.prospect.score", "acquisition.brand-pack",
      "acquisition.business-case", "acquisition.preview.create", "acquisition.eligibility.check",
      "acquisition.stage.transition", "acquisition.offer.recommend", "acquisition.discovery.briefing",
      "acquisition.response.classify", "acquisition.delivery.manifest", "acquisition.feedback.record",
      "acquisition.portfolio.register");
  }

  const cinema = deps.cinema;
  if (cinema) {
    add({ toolId: "cinema.campaign.plan", description: "Create draft creative campaign within USD 5 cap (approval-gated)",
      requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ title: z.string().min(1), commercialObjective: z.string().min(1),
        budgetCapCents: z.number().int().min(0).max(500) }),
      outputSchema: z.object({ id: z.string(), status: z.string() }),
      execute: async (input, ctx) => { const r = await cinema.createCampaign({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input });
        return { output: { id: r.id, status: r.status }, actualCostCents: 0 }; } });
    add({ toolId: "cinema.scene.schedule", description: "Add draft scene to campaign (approval-gated)",
      requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ campaignId: z.string().min(1), sceneNumber: z.number().int().min(1).max(200),
        durationSeconds: z.number().min(0).max(600), imagePrompt: z.string().min(1).max(4000),
        motionPrompt: z.string().max(4000).optional() }),
      outputSchema: z.object({ id: z.string(), campaignId: z.string(), sceneNumber: z.number() }),
      execute: async (input, ctx) => ({ output: await cinema.addScene(clean({
        workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, ...input })), actualCostCents: 0 }) });
    add({ toolId: "cinema.image.generate",
      description: "Queue budget-reserved image job via Cinema governor (approval-gated; queued != generated)",
      requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "financial",
      inputSchema: z.object({ campaignId: z.string().min(1), sceneId: z.string().min(1).nullable().optional(),
        model: z.string().min(1), prompt: z.string().min(1).max(4000),
        estimatedCostCents: z.number().int().min(0).max(500), prepaidWalletVerified: z.boolean().default(false) }),
      outputSchema: z.object({ jobId: z.string(), status: z.string(), deduplicated: z.boolean() }),
      execute: async (input, ctx) => { const r = await cinema.submitMediaJob({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, campaignId: input.campaignId,
          ...(input.sceneId !== undefined ? { sceneId: input.sceneId } : {}),
          provider: "openai_images", model: input.model, generationType: "text_to_image",
          idempotencyKey: ctx.idempotencyKey, prompt: input.prompt,
          estimatedCostCents: input.estimatedCostCents,
          prepaidWalletVerified: input.prepaidWalletVerified ?? false });
        // Cinema governor owns the reservation; tool layer charges 0 to
        // avoid double-reserving the same spend.
        return { output: { jobId: r.id, status: r.status, deduplicated: r.deduplicated },
          actualCostCents: 0 }; } });
  } else skipped.push("cinema.campaign.plan", "cinema.scene.schedule", "cinema.image.generate");

  if (deps.ghlSync) {
    const ghlSync = deps.ghlSync;
    add({ toolId: "ghl.sync.register",
      description: "Register GHL sync mapping as pending_verification (agent cannot assert read-after-write; approval-gated)",
      requiredRole: "admin", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "external_side_effect",
      inputSchema: z.object({ locationId: z.string().min(1),
        entityType: z.enum(["contact", "opportunity", "social_post", "product", "order"]),
        internalEntityId: z.string().min(1), externalEntityId: z.string().min(1),
        sourceOfTruth: z.enum(["ghl", "triapp", "payment_processor"]) }),
      outputSchema: z.object({ id: z.string(), syncStatus: z.string() }),
      execute: async (input, ctx) => { const r = await ghlSync.recordSyncMapping({
          workspaceId: ctx.workspaceId, ...input, verifiedReadAfterWrite: false });
        return { output: { id: r.id, syncStatus: r.syncStatus }, actualCostCents: 0 }; } });
  } else skipped.push("ghl.sync.register");

  if (deps.skillFactory) {
    const skillFactory = deps.skillFactory;
    add({ toolId: "skill.proposal.invoke", description: "Invoke certified commercial proposal skill (approval-gated)",
      requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true, riskLevel: "write_internal",
      inputSchema: z.object({ clientName: z.string().min(1), offerCode: z.string().min(1),
        transcript: z.string().min(1).max(20000) }),
      outputSchema: z.object({ status: z.string() }),
      execute: async (input, ctx) => { const r = await skillFactory.invokeCertifiedSkill({
          workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId,
          skillId: "commercial.client-proposal", idempotencyKey: ctx.idempotencyKey,
          input: { ...input } }) as { status?: string };
        return { output: { status: String(r.status ?? "completed") }, actualCostCents: 0 }; } });
  } else skipped.push("skill.proposal.invoke");

  if (deps.apify?.isConfigured()) {
    const apify = deps.apify;
    add({ toolId: "apify.approved.run",
      description: "Run allowlisted Apify actor only (approval-gated, paid, capped items)",
      requiredRole: "admin", estimatedMaxCostCents: 50, requiresApproval: true, riskLevel: "financial",
      provider: "apify",
      inputSchema: z.object({ actorId: z.string().min(1),
        actorInput: z.record(z.string(), z.unknown()).default({}),
        maxItems: z.number().int().min(1).max(50).default(10) }),
      outputSchema: z.object({ runId: z.string(), itemCount: z.number() }),
      execute: async (input) => {
        if (!apify.isActorApproved(input.actorId)) {
          throw new PolicyBlockedError(
            `Apify actor "${input.actorId}" is not on the approved allowlist`,
            "APPROVAL_REQUIRED", 403);
        }
        const r = await apify.runActorAndFetchDataset({ actorId: input.actorId,
          actorInput: input.actorInput ?? {}, maxItems: input.maxItems ?? 10 });
        return { output: { runId: r.runId, itemCount: r.items.length } };
      } });
  } else skipped.push("apify.approved.run");
}


/** Every tool any manifest may allowlist; readiness must account for all. */
export const GOVERNED_TOOL_IDS: readonly string[] = [
  "memory.query", "memory.store", "nexus.job.submit", "nexus.job.lease",
  "nexus.heartbeat.record", "mission.propose", "project.plan", "sentinel.inspect",
  "audit.read", "asset.verify", "briefing.prepare", "finance.pnl.compute",
  "finance.policy.read", "finance.reconcile",
  "acquisition.markets", "acquisition.pilot", "acquisition.unit-economics",
  "acquisition.prospect.upsert", "acquisition.prospect.score", "acquisition.brand-pack",
  "acquisition.business-case", "acquisition.preview.create", "acquisition.eligibility.check",
  "acquisition.stage.transition", "acquisition.offer.recommend", "acquisition.discovery.briefing",
  "acquisition.response.classify", "acquisition.delivery.manifest", "acquisition.feedback.record",
  "acquisition.portfolio.register", "cinema.campaign.plan", "cinema.scene.schedule",
  "cinema.image.generate", "ghl.sync.register", "skill.proposal.invoke", "apify.approved.run",
];

export function manifestToolCoverage(
  tools: ToolGateway,
  manifests: readonly { agentId: string; toolAllowlist: readonly string[] }[],
): Array<{ agentId: string; registeredTools: string[]; blockedTools: string[] }> {
  return manifests.map((m) => ({
    agentId: m.agentId,
    registeredTools: m.toolAllowlist.filter((t) => tools.hasTool(t)),
    blockedTools: m.toolAllowlist.filter((t) => !tools.hasTool(t)),
  }));
}

export function assertCoreToolsRegistered(tools: ToolGateway): void {
  const required = ["memory.query", "memory.store", "nexus.job.submit", "mission.propose"];
  const missing = required.filter((t) => !tools.hasTool(t));
  if (missing.length > 0) {
    throw new PolicyBlockedError(
      `Core governed tools not registered: ${missing.join(", ")}`, "TOOL_NOT_REGISTERED", 503);
  }
}
