import { createHash } from "node:crypto";
import { z } from "zod";
import type { DatabaseClient } from "../../db/types.js";
import { PolicyBlockedError } from "../../errors/app-error.js";
import type { ApexExecutiveEngine } from "../apex/apex-executive-engine.js";
import type { CommerceAndFinancialLedger } from "../commerce/commerce-ledger.js";
import type { FinancialGovernor } from "../financial/financial-governor.js";
import type { ScopedMemoryService } from "../memory/memory-service.js";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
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
    inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }),
    outputSchema: z.object({ results: z.array(z.object({
      id: z.string(), content: z.string(), score: z.number(), retrievalMode: z.string() })) }),
    execute: async (input, ctx) => {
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
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: true,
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
    toolId: "nexus.job.submit", description: "Submit bounded NEXUS job",
    requiredRole: "member", estimatedMaxCostCents: 0, requiresApproval: false,
    inputSchema: z.object({ jobType: z.string().min(1), payload: z.record(z.unknown()).default({}) }),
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
    requiredRole: "viewer", estimatedMaxCostCents: 0, requiresApproval: false,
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

  return { registered, skipped };
}

export function assertCoreToolsRegistered(tools: ToolGateway): void {
  const required = ["memory.query", "memory.store", "nexus.job.submit", "mission.propose"];
  const missing = required.filter((t) => !tools.hasTool(t));
  if (missing.length > 0) {
    throw new PolicyBlockedError(
      `Core governed tools not registered: ${missing.join(", ")}`, "TOOL_NOT_REGISTERED", 503);
  }
}
