import { ValidationError } from "../../errors/app-error.js";
import { SOURCE_OF_TRUTH_REGISTRY } from "../intelligence/source-of-truth-registry.js";

interface GraphCapability {
  capabilityId: string;
  description: string;
  status: string;
  allowedAgentIdentities: string[];
  costClassification: "zero_cost_deterministic" | "prepaid_budgeted";
  requiresApproval: boolean;
}
interface GraphRegistryInput {
  generatedAt: string;
  executableCapabilities: GraphCapability[];
  coreAgents: Array<{ agentId: string; name: string; toolAllowlist: string[] }>;
  workflowCatalog: ReadonlyArray<{ workflowId: string; status: string; owningEngine: string; executionBackend: string }>;
  externalProviders: Array<{ id: string; status: string }>;
  skillCatalog: Array<{ skillId: string; version: string; lifecycle: string; requiredTools: string[] }>;
  mcpServers: Array<{ serverId: string; name: string; executionStatus: string }>;
}

type NodeKind = "workspace" | "capability" | "agent_manifest" | "tool_reference" | "agent_identity" | "workflow" | "engine" | "backend" | "provider" | "skill" | "mcp" | "authority" | "entity";
export interface OperationalNode {
  id: string;
  kind: NodeKind;
  label: string;
  status: string;
}
export interface OperationalEdge {
  from: string;
  to: string;
  relation: string;
}
export interface OperationalGraph {
  workspaceId: string;
  generatedAt: string;
  nodes: OperationalNode[];
  edges: OperationalEdge[];
}

/** Derived from canonical registries, not a separate registry or a claim of live availability. */
export function buildOperationalGraph(workspaceId: string, snapshot: GraphRegistryInput): OperationalGraph {
  const nodes = new Map<string, OperationalNode>();
  const edges: OperationalEdge[] = [];
  const add = (kind: NodeKind, key: string, label: string, status: string) => {
    const id = JSON.stringify([kind, key]);
    nodes.set(id, { id, kind, label, status });
    return id;
  };
  const link = (from: string, to: string, relation: string) => edges.push({ from, to, relation });
  const workspace = add("workspace", workspaceId, "Current workspace", "scoped");
  for (const capability of snapshot.executableCapabilities) {
    const id = add("capability", capability.capabilityId, capability.description, capability.status);
    link(workspace, id, "discovers");
    for (const identity of capability.allowedAgentIdentities) {
      link(add("agent_identity", identity, identity, "declared_identity"), id, "declared_allowed_identity");
    }
    link(id, add("engine", "GovernedExecutionProtocol", "Governed execution protocol", "registered"), "dispatches_through");
  }
  const registered = new Set(snapshot.executableCapabilities.map(capability => capability.capabilityId));
  const toolReference = (toolId: string) => registered.has(toolId)
    ? JSON.stringify(["capability", toolId])
    : add("tool_reference", toolId, toolId, "not_registered_in_execution_protocol");
  for (const manifest of snapshot.coreAgents) {
    const id = add("agent_manifest", manifest.agentId, manifest.name, "registered_manifest");
    link(workspace, id, "registered_manifest");
    for (const toolId of manifest.toolAllowlist) link(id, toolReference(toolId), "manifest_allowlist");
  }
  for (const workflow of snapshot.workflowCatalog) {
    const id = add("workflow", workflow.workflowId, workflow.workflowId, workflow.status);
    link(workspace, id, "catalogues");
    link(id, add("engine", workflow.owningEngine, workflow.owningEngine, "catalogued_owner"), "catalogued_owner");
    link(id, add("backend", workflow.executionBackend, workflow.executionBackend, "catalogued_backend"), "catalogued_backend");
  }
  for (const provider of snapshot.externalProviders) {
    link(workspace, add("provider", provider.id, provider.id, provider.status), "configuration_status");
  }
  for (const skill of snapshot.skillCatalog) {
    const id = add("skill", JSON.stringify([skill.skillId, skill.version]), skill.skillId, skill.lifecycle);
    link(workspace, id, "registered_skill");
    for (const toolId of skill.requiredTools) link(id, toolReference(toolId), "requires_declared_tool");
  }
  for (const server of snapshot.mcpServers) {
    link(workspace, add("mcp", server.serverId, server.name, server.executionStatus), "registered_server");
  }
  for (const entity of SOURCE_OF_TRUTH_REGISTRY) {
    const id = add("entity", entity.entityType, entity.entityType, "policy_defined");
    link(workspace, id, "subject_to_ownership_policy");
    link(id, add("authority", entity.authoritativeOwner, entity.authoritativeOwner, "policy_defined"), "authoritative_owner");
  }
  return { workspaceId, generatedAt: snapshot.generatedAt, nodes: [...nodes.values()], edges };
}

export interface CandidateStep {
  stepId: string;
  capabilityId: string;
  producerAgent: string;
  dependsOn: string[];
  estimatedCostCents: number;
}

/** An advisory dependency compiler. No job, approval, reservation or provider request is created. */
export function compileCandidatePlan(snapshot: Pick<GraphRegistryInput, "executableCapabilities">, steps: CandidateStep[]) {
  if (steps.length < 1 || steps.length > 64) throw new ValidationError("Plan must contain 1 to 64 steps");
  const byId = new Map(steps.map(step => [step.stepId, step]));
  if (byId.size !== steps.length) throw new ValidationError("Duplicate step IDs");
  const capabilities = new Map(snapshot.executableCapabilities.map(capability => [capability.capabilityId, capability]));
  const blockers: Array<{ stepId: string; reason: string }> = [];
  let totalEstimatedCostCents = 0;
  for (const step of steps) {
    if (!step.stepId.trim() || !Number.isSafeInteger(step.estimatedCostCents) || step.estimatedCostCents < 0) throw new ValidationError("Invalid step identifier or cost");
    if (new Set(step.dependsOn).size !== step.dependsOn.length || step.dependsOn.some(id => !byId.has(id) || id === step.stepId)) throw new ValidationError("Unknown, duplicate or self dependency");
    const cap = capabilities.get(step.capabilityId);
    if (!cap) throw new ValidationError("Capability is not registered in the governed execution protocol: " + step.capabilityId);
    if (!cap.allowedAgentIdentities.includes(step.producerAgent)) throw new ValidationError("Producer identity is not declared for capability");
    if (cap.costClassification === "zero_cost_deterministic" && step.estimatedCostCents !== 0) throw new ValidationError("Zero-cost capability requires zero estimated cost");
    if (cap.costClassification === "prepaid_budgeted") {
      if (step.estimatedCostCents === 0) throw new ValidationError("Budgeted capability requires a positive cost estimate");
      blockers.push({ stepId: step.stepId, reason: "financial_admission_required" });
    }
    if (cap.requiresApproval) blockers.push({ stepId: step.stepId, reason: "owner_approval_required" });
    if (cap.status !== "completed_execution_record") blockers.push({ stepId: step.stepId, reason: "execution_not_yet_verified" });
    totalEstimatedCostCents += step.estimatedCostCents;
    if (!Number.isSafeInteger(totalEstimatedCostCents)) throw new ValidationError("Cost estimate overflow");
  }
  if (totalEstimatedCostCents > 500) throw new ValidationError("Plan exceeds the constitutional daily spending ceiling");
  const completed = new Set<string>();
  const layers: string[][] = [];
  while (completed.size < steps.length) {
    const ready = steps.filter(step => !completed.has(step.stepId) && step.dependsOn.every(id => completed.has(id))).map(step => step.stepId);
    if (ready.length === 0) throw new ValidationError("Cyclic mission dependencies");
    layers.push(ready);
    ready.forEach(id => completed.add(id));
  }
  const blocked = new Set(blockers.map(item => item.stepId));
  for (const layer of layers) {
    for (const id of layer) {
      if (byId.get(id)!.dependsOn.some(dependency => blocked.has(dependency))) {
        blockers.push({ stepId: id, reason: "dependency_unresolved" });
        blocked.add(id);
      }
    }
  }
  return { status: "advisory_only" as const, executionAuthorized: false, totalEstimatedCostCents, layers, blockers, steps };
}
