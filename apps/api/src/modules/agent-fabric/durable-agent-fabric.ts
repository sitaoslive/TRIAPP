import { createHash } from "node:crypto";
import { z } from "zod";
import type { DatabaseClient } from "../../db/types.js";
import { ConflictError, NotFoundError, ValidationError } from "../../errors/app-error.js";
import type { AgentManifestRegistry } from "../agents/agent-registry.js";
import type { GovernedAgentRuntime } from "../agents/agent-runtime.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import { FLAG_AUTONOMOUS_MISSIONS, type FeatureFlagService } from "../flags/feature-flags.js";
import type { HermesSessionService, HermesAgentRole } from "../hermes/hermes-session-service.js";
import type { GoalAndAutonomyEngine } from "../intelligence/goal-and-autonomy-engine.js";
import { redactSensitiveContent, isLexWorkspaceSlug } from "../memory/memory-service.js";
import { verifyAgentArtifactEvidence } from "../missions/agent-artifact-evidence.js";
import type { MissionAndSentinelEngine } from "../missions/mission-engine.js";
import { AGENT_MISSION_JOB_TYPE, type NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import { BlockedJobError, type NexusHandlerJob } from "../nexus/worker-runtime.js";
import { wrapUntrustedContent } from "../security/untrusted-content.js";
import type { ToolGateway } from "../tools/tool-gateway.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import { validateHandoff, type MissionContract } from "./agent-fabric.js";

const identifier = z.string().trim().min(1).max(120);
const stepSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  agentId: identifier, objective: z.string().trim().min(1).max(1800),
  dependsOn: z.array(identifier).max(11),
  allowedTools: z.array(identifier).max(5),
  maxTurns: z.number().int().min(1).max(4),
  modelTier: z.enum(["routine", "standard", "reasoning"]).optional(),
}).strict();
export const AgentMissionPlanSchema = z.object({
  workspaceId: identifier, missionId: identifier,
  authorizationExpiresAt: z.string().datetime(),
  modelDataConsent: z.literal("mission_objective_and_explicit_tool_results"),
  goalId: identifier.optional(),
  steps: z.array(stepSchema).min(1).max(12),
}).strict();
type Plan = z.infer<typeof AgentMissionPlanSchema>;
const bindingSchema = z.object({
  authorizationExpiresAt: z.string().datetime(),
  modelDataConsent: z.literal("mission_objective_and_explicit_tool_results"),
  goalId: identifier.optional(), step: stepSchema, missionBindingSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
type Binding = z.infer<typeof bindingSchema>;
type MissionRow = { id: string; project_id: string; objective: string; status: string;
  autonomy_level: number; stop_conditions_json: string; project_status: string; slug: string };
type BindingRow = { mission_id: string; actor_user_id: string; step_key: string; plan_sha256: string; spec_json: string };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Deliberately narrow until individual tools have data-transfer and side-effect commissioning.
const approvedTools = new Set(["memory.query", "acquisition.markets", "finance.policy.read"]);
const evidence = ["governed_execution_trace", "hermes_checkpoint", "independent_sentinel_draft_inspection"];
const hashPattern = /^[a-f0-9]{64}$/;
const missionBindingHash = (mission: MissionRow) => hash({
  projectId: mission.project_id, objective: mission.objective, stops: mission.stop_conditions_json,
  autonomyLevel: mission.autonomy_level,
});

export class DurableAgentFabric {
  public constructor(private readonly deps: {
    db: DatabaseClient; workspaces: WorkspaceService; nexus: NexusOrchestrator;
    agents: AgentManifestRegistry; tools: ToolGateway; agentRuntime: GovernedAgentRuntime;
    missions: MissionAndSentinelEngine; hermesSessions: HermesSessionService;
    emergency: EmergencyControlsService; flags: FeatureFlagService; goalAutonomy: GoalAndAutonomyEngine;
  }) {}

  private async mission(workspaceId: string, missionId: string): Promise<MissionRow> {
    const row = (await this.deps.db.query<MissionRow>(
      `SELECT m.id,m.project_id,m.objective,m.status,m.autonomy_level,m.stop_conditions_json,p.status AS project_status,w.slug
       FROM missions m JOIN projects p ON p.id=m.project_id AND p.workspace_id=m.workspace_id
       JOIN workspaces w ON w.id=m.workspace_id WHERE m.id=$1 AND m.workspace_id=$2`,
      [missionId, workspaceId])).rows[0];
    if (!row) throw new NotFoundError("Mission not found in workspace");
    if (isLexWorkspaceSlug(row.slug)) throw new ConflictError("LEX is isolated from shared agent execution");
    return row;
  }

  private async authorize(workspaceId: string, actor: string, mission: MissionRow, grant: Binding): Promise<void> {
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId, actor, "owner");
    if (missionBindingHash(mission) !== grant.missionBindingSha256 || mission.project_status !== "active" || mission.autonomy_level < 2 ||
        Date.parse(grant.authorizationExpiresAt) <= Date.now()) {
      throw new BlockedJobError("MISSION_AUTHORIZATION_BLOCKED", "Active project, L2+ and unexpired owner grant required");
    }
    await this.deps.emergency.assertExecutionNotHalted(workspaceId);
    await this.deps.emergency.assertNotHalted([
      { scopeType: "project", scopeId: mission.project_id },
      { scopeType: "agent", scopeId: grant.step.agentId },
    ]);
    await this.deps.flags.assertEnabled(FLAG_AUTONOMOUS_MISSIONS, workspaceId, { allowWhenUnregistered: true });
    this.deps.goalAutonomy.authorizeAction({ workspaceAutonomyLevel: "L2_EXECUTE_INTERNAL",
      actionCategory: "autonomous_internal", hasValidStandingDelegation: false, hasExplicitOwnerApproval: true });
    if (grant.goalId) {
      const goal = (await this.deps.db.query<{status: string; autonomy_level: string}>(
        "SELECT status,autonomy_level FROM persistent_goals WHERE id=$1 AND workspace_id=$2", [grant.goalId, workspaceId])).rows[0];
      if (!goal || goal.status !== "active" || !["L2_EXECUTE_INTERNAL","L3_DELEGATED_EXTERNAL","L4_CONTINUOUS_MANAGED"].includes(goal.autonomy_level)) {
        throw new BlockedJobError("GOAL_BLOCKED", "Linked goal must be active and authorize internal execution");
      }
    }
    if ([mission.objective, mission.stop_conditions_json, grant.step.objective].some(v => redactSensitiveContent(v) !== v))
      throw new BlockedJobError("SENSITIVE_MISSION_INPUT", "Remove sensitive identifiers or credentials before external model transfer");
    const manifest = this.deps.agents.get(grant.step.agentId);
    if (["agent-sentinel-verifier","agent-nexus-orchestrator","agent-trinity-personal"].includes(manifest.agentId)) {
      throw new ValidationError("Control-plane and private personal agents cannot be mission producers in this profile");
    }
    if (grant.step.maxTurns > manifest.maxTurns) throw new ValidationError("Step exceeds manifest turn limit");
    for (const id of grant.step.allowedTools) {
      const tool = this.deps.tools.listTools().find(t => t.toolId === id);
      if (!approvedTools.has(id) || !manifest.toolAllowlist.includes(id) || !tool ||
        tool.requiresApproval || tool.estimatedMaxCostCents !== 0 || tool.riskLevel !== "read_only") {
        throw new ValidationError("Tool is not commissioned for bounded read-only mission execution: " + id);
      }
    }
  }

  public async submit(raw: Plan, actorUserId: string) {
    const plan = AgentMissionPlanSchema.parse(raw);
    await this.deps.workspaces.assertWorkspaceAccess(plan.workspaceId, actorUserId, "owner");
    const mission = await this.mission(plan.workspaceId, plan.missionId);
    if (Date.parse(plan.authorizationExpiresAt) > Date.now() + 24 * 3600_000) {
      throw new ValidationError("Authorization expiry cannot exceed 24 hours");
    }
    const keys = new Set(plan.steps.map(s => s.key));
    if (keys.size !== plan.steps.length) throw new ValidationError("Duplicate step key");
    const visited = new Set<string>(), visiting = new Set<string>();
    const visit = (key: string) => {
      if (visited.has(key)) return;
      if (visiting.has(key)) throw new ValidationError("Cyclic mission dependency");
      const step = plan.steps.find(s => s.key === key);
      if (!step) throw new ValidationError("Unknown dependency " + key);
      if (new Set(step.dependsOn).size !== step.dependsOn.length || new Set(step.allowedTools).size !== step.allowedTools.length)
        throw new ValidationError("Duplicate dependency or tool grant");
      visiting.add(key);
      for (const dep of step.dependsOn) visit(dep);
      visiting.delete(key); visited.add(key);
    };
    for (const key of keys) visit(key);
    const stops = z.array(z.string().min(1)).min(1).parse(JSON.parse(mission.stop_conditions_json));
    const planSha256 = hash({ plan, missionBindingSha256: missionBindingHash(mission) });
    const parent: MissionContract = {
      id: mission.id, workspaceId: plan.workspaceId, intent: mission.objective, authorizationRef: planSha256,
      constraints: { permissions: [...new Set(plan.steps.flatMap(s => s.allowedTools))], budgetCapCents: 0,
        outboundAllowed: false, deploymentAllowed: false, liveTradingAllowed: false, paidInferenceAllowed: false },
      evidenceRequired: evidence, stopConditions: stops, dependencies: [], leaseTargets: [],
      status: "queued", attempts: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const steps = [];
    for (const step of plan.steps) {
      const grant = bindingSchema.parse({ authorizationExpiresAt: plan.authorizationExpiresAt,
        modelDataConsent: plan.modelDataConsent, goalId: plan.goalId, step, missionBindingSha256: missionBindingHash(mission) });
      await this.authorize(plan.workspaceId, actorUserId, mission, grant);
      validateHandoff(parent, { fromAgent: "APEX", toAgent: step.agentId, missionId: mission.id,
        authorizationRef: planSha256, inputRef: step.key, constraints: { ...parent.constraints, permissions: step.allowedTools },
        evidenceRequired: evidence, stopConditions: stops });
      steps.push({ key: step.key, dependsOn: step.dependsOn, spec: grant });
    }
    return this.deps.nexus.submitAgentMissionGraph({ workspaceId: plan.workspaceId, missionId: plan.missionId,
      actorUserId, planSha256, steps });
  }

  public async execute(job: NexusHandlerJob) {
    if (job.jobType !== AGENT_MISSION_JOB_TYPE || !job.workerId || job.estimatedCostCents !== 0)
      throw new BlockedJobError("INVALID_AGENT_MISSION_JOB", "Canonical zero-cost graph lease required");
    const workerId = job.workerId;
    const row = (await this.deps.db.query<BindingRow>(
      "SELECT mission_id,actor_user_id,step_key,plan_sha256,spec_json FROM mission_agent_steps WHERE job_id=$1 AND workspace_id=$2",
      [job.id, job.workspaceId])).rows[0];
    if (!row || row.mission_id !== job.payload.missionId || row.step_key !== job.payload.stepKey ||
      row.plan_sha256 !== job.payload.planSha256) throw new BlockedJobError("GRAPH_BINDING_MISMATCH", "Immutable graph binding required");
    const grant = bindingSchema.parse(JSON.parse(row.spec_json));
    const guard = async () => {
      const mission = await this.mission(job.workspaceId, row.mission_id);
      if (mission.status !== "running") throw new BlockedJobError("MISSION_NOT_RUNNING", "Mission no longer running");
      await this.authorize(job.workspaceId, row.actor_user_id, mission, grant);
      await this.deps.nexus.extendLease({ workspaceId: job.workspaceId, jobId: job.id, workerId, leaseSeconds: 180 });
      return mission;
    };
    const mission = await guard();
    const predecessors = (await this.deps.db.query<{step_key: string; job_id: string; result_json: string; status: string; spec_json: string; actor_user_id: string; mission_id: string; plan_sha256: string}>(
      `SELECT s.step_key,s.job_id,s.spec_json,s.actor_user_id,s.mission_id,s.plan_sha256,j.result_json,j.status FROM mission_agent_dependencies d
       JOIN mission_agent_steps s ON s.job_id=d.prerequisite_job_id AND s.workspace_id=d.workspace_id
       JOIN nexus_jobs j ON j.id=s.job_id AND j.workspace_id=s.workspace_id
       WHERE d.job_id=$1 AND d.workspace_id=$2 ORDER BY s.step_key`, [job.id, job.workspaceId])).rows;
    if (predecessors.length !== grant.step.dependsOn.length) throw new BlockedJobError("DEPENDENCY_MISMATCH", "Incomplete dependency bindings");
    const inputs = [];
    for (const p of predecessors) {
      const result = JSON.parse(p.result_json ?? "{}");
      const predecessor = bindingSchema.parse(JSON.parse(p.spec_json));
      if (!grant.step.dependsOn.includes(p.step_key) || p.status !== "completed" ||
          p.mission_id !== row.mission_id || p.plan_sha256 !== row.plan_sha256 ||
          p.actor_user_id !== row.actor_user_id || predecessor.step.key !== p.step_key ||
          !await verifyAgentArtifactEvidence(this.deps.db, { workspaceId: job.workspaceId, jobId: p.job_id,
            missionId: row.mission_id, agentId: predecessor.step.agentId, actorUserId: p.actor_user_id, result })) {
        throw new BlockedJobError("DEPENDENCY_UNVERIFIED", "Exact independently verified predecessor draft required");
      }
      inputs.push(wrapUntrustedContent(p.step_key, redactSensitiveContent(result.draft).slice(0, 1000)));
    }
    const role: HermesAgentRole = grant.step.agentId === "agent-apex-omni" ? "APEX"
      : grant.step.agentId === "agent-finance-governor" ? "FINANCE" : "NEXUS";
    const session = await this.deps.hermesSessions.createSession({ workspaceId: job.workspaceId,
      ownerUserId: row.actor_user_id, agentRole: role, missionId: row.mission_id, projectId: mission.project_id,
      modelConfig: { jobId: job.id, agentId: grant.step.agentId, planSha256: row.plan_sha256 } });
    try {
      const manifest = this.deps.agents.get(grant.step.agentId);
      const run = await this.deps.agentRuntime.run({
        workspaceId: job.workspaceId, actorUserId: row.actor_user_id, agentId: grant.step.agentId,
        objective: `Role: ${manifest.mission}. ${manifest.responsibility}\nMission: ${mission.objective.slice(0,1800)}\nStep: ${grant.step.objective}\nStop conditions: ${mission.stop_conditions_json.slice(0,1000)}\nProduce a draft, identify uncertainty; never claim real execution or revenue.\n${inputs.join("\n").slice(0,4500)}`,
        idempotencyKey: "fabric:" + job.id, maxCostCents: 0, maxTurns: grant.step.maxTurns,
        tier: grant.step.modelTier ?? "routine",
        maxToolCalls: grant.step.maxTurns - 1, allowedToolIds: grant.step.allowedTools,
        readOnlyFreeToolsOnly: true, strictEvidence: true, suppressLearningHints: true,
        hermesSessionId: session.id, deadlineMs: 45000, beforeAction: async () => { await guard(); },
      });
      await guard();
      if (run.status !== "completed" || run.totalCostCents !== 0 || !hashPattern.test(run.evidenceSha256))
        throw new BlockedJobError("GOVERNED_RUN_BLOCKED", "Run did not complete with zero-cost evidence");
      const trace = (await this.deps.db.query<{id: string}>(
        "SELECT id FROM execution_traces WHERE id=$1 AND workspace_id=$2 AND agent_id=$3 AND status='completed' AND cost_cents=0 AND evidence_ref=$4",
        [run.runId, job.workspaceId, grant.step.agentId, "sha256:" + run.evidenceSha256])).rows[0];
      if (!trace) throw new BlockedJobError("TRACE_MISSING", "Persisted execution evidence required");
      const assessment = await this.deps.missions.evaluateArtifactIndependently({
        workspaceId: job.workspaceId, targetType: "mission_output", targetId: job.id,
        producerAgent: grant.step.agentId,
        artifactPayload: { draft: run.finalText, runId: run.runId, evidenceSha256: run.evidenceSha256 },
      });
      if (!assessment.inspection.passed) throw new BlockedJobError("SENTINEL_REJECTED", "Independent draft integrity check failed");
      await guard();
      await this.deps.hermesSessions.closeSession({ workspaceId: job.workspaceId, actorUserId: row.actor_user_id, sessionId: session.id });
      return { actualCostCents: 0, result: { status: "sentinel_verified_draft", draft: run.finalText,
        runId: run.runId, evidenceSha256: run.evidenceSha256, inspectionId: assessment.inspection.id,
        artifactHash: assessment.artifactHash, hermesSessionId: session.id, verifiedRevenue: false } };
    } catch (error) {
      await this.deps.hermesSessions.pauseSession({ workspaceId: job.workspaceId, actorUserId: row.actor_user_id,
        sessionId: session.id }).catch(() => undefined);
      throw error;
    }
  }

  public async status(workspaceId: string, missionId: string, actorUserId: string) {
    await this.deps.workspaces.assertWorkspaceAccess(workspaceId, actorUserId, "owner");
    const mission = await this.mission(workspaceId, missionId);
    const rows = await this.deps.db.query<{step_key: string; job_id: string; plan_sha256: string; status: string; result_json: string | null; last_error: string | null}>(
      `SELECT s.step_key,s.job_id,s.plan_sha256,j.status,j.result_json,j.last_error FROM mission_agent_steps s
       JOIN nexus_jobs j ON j.id=s.job_id AND j.workspace_id=s.workspace_id WHERE s.workspace_id=$1 AND s.mission_id=$2 ORDER BY s.step_key`,
      [workspaceId, missionId]);
    return { missionId, status: mission.status, steps: rows.rows.map(r => ({ stepKey: r.step_key, jobId: r.job_id,
      planSha256: r.plan_sha256, status: r.status, result: r.result_json ? JSON.parse(r.result_json) : null, lastError: r.last_error })) };
  }
}
