import { createFullAgentRegistry } from "../agents/agent-registry.js";
import { buildBrainRegistry, type BrainRegistryEntry } from "./brain-registry.js";
import { GOVERNED_TOOL_IDS } from "../agents/governed-tools.js";
import {
  EXECUTABLE_JOB_TYPES,
  GATED_JOB_TYPES,
  SEPARATE_PATH_JOB_TYPES,
} from "../nexus/worker-runtime.js";
import { CANONICAL_AUTONOMOUS_SCHEDULES } from "../workflows/autonomous-scheduler.js";
import { NATIVE_WORKFLOW_CATALOG } from "../workflows/native-workflow-catalog.js";

/**
 * P0-10 registry integrity audit: every manifest / skill / workflow /
 * schedule entry is traced to a registered handler and an approved
 * capability. Anything that cannot be traced is classified fail-closed
 * (`executable: false` with a machine-readable violation) — never silently
 * treated as runnable. This reuses the existing registries
 * (NATIVE_WORKFLOW_CATALOG, CANONICAL_AUTONOMOUS_SCHEDULES, agent manifests,
 * GOVERNED_TOOL_IDS, NEXUS executable/gated/separate-path job types); it adds no second
 * registry and approves nothing by itself.
 */

export type RegistryEntryKind = "workflow" | "schedule" | "agent_tool" | "skill";

export type HandlerStatus =
  | "executable"
  | "capability_gated"
  | "separate_path"
  | "blocked_explicit"
  | "unregistered";

export interface RegistryAuditEntry {
  kind: RegistryEntryKind;
  id: string;
  /** Owning manifest/agent when the entry is a tool/capability reference. */
  ownerId: string | null;
  handlerStatus: HandlerStatus;
  /** Capabilities/tools referenced by the entry that are not approved. */
  unapprovedCapabilities: string[];
  violations: string[];
  /** Only true when a real handler exists AND every capability is approved. */
  executable: boolean;
}

export interface RegistryAuditReport {
  entries: RegistryAuditEntry[];
  summary: {
    total: number;
    executable: number;
    blockedExplicit: number;
    capabilityGated: number;
    separatePath: number;
    unregistered: number;
    withViolations: number;
  };
  /** Entries that must stay fail-closed until a handler/capability lands. */
  failClosed: RegistryAuditEntry[];
  /** Governed 25-brain map (derived states; liveVerified always false). */
  brains: BrainRegistryEntry[];
  brainSummary: ReturnType<typeof buildBrainRegistry>["summary"];
}

export interface SkillManifestRecord {
  id: string;
  version: string;
  requiredCapabilities: string[];
  risk: string | null;
  externalDelivery: string | null;
}

/**
 * Minimal deterministic parser for the repo's skills/<name>/manifest.yaml
 * shape (id, version, risk, capabilities.required list,
 * permissions.external_delivery). Deliberately not a general YAML parser:
 * unknown structure yields empty fields, which the audit then flags.
 */
export function parseSkillManifestYaml(text: string): SkillManifestRecord {
  const scalar = (key: string): string | null => {
    const match = new RegExp(`^${key}:\\s*(\\S.*)$`, "m").exec(text);
    return match?.[1]?.trim() ?? null;
  };
  const requiredCapabilities: string[] = [];
  const lines = text.split(/\r?\n/);
  let inCapabilities = false;
  let inRequired = false;
  for (const line of lines) {
    if (/^capabilities:\s*$/.test(line)) {
      inCapabilities = true;
      inRequired = false;
      continue;
    }
    if (inCapabilities && /^\s{2}required:\s*$/.test(line)) {
      inRequired = true;
      continue;
    }
    if (inRequired) {
      const item = /^\s{4}-\s*(\S+)\s*$/.exec(line);
      if (item?.[1]) {
        requiredCapabilities.push(item[1]);
        continue;
      }
      if (/^\S/.test(line) || /^\s{2}\S/.test(line)) inRequired = false;
    }
    if (/^\S/.test(line) && !/^capabilities:/.test(line)) {
      inCapabilities = false;
      inRequired = false;
    }
  }
  const external = /^\s{2}external_delivery:\s*(\S+)\s*$/m.exec(text);
  return {
    id: scalar("id") ?? "",
    version: scalar("version") ?? "",
    requiredCapabilities,
    risk: scalar("risk"),
    externalDelivery: external?.[1] ?? null,
  };
}

function handlerStatusFor(
  id: string,
  executableHandlers: ReadonlySet<string>,
  blockedHandlers: Readonly<Record<string, string>>,
  gatedHandlers: ReadonlySet<string> = new Set(),
  separatePathHandlers: ReadonlySet<string> = new Set(),
): HandlerStatus {
  if (executableHandlers.has(id)) return "executable";
  if (gatedHandlers.has(id)) return "capability_gated";
  if (separatePathHandlers.has(id)) return "separate_path";
  if (id in blockedHandlers) return "blocked_explicit";
  return "unregistered";
}

export interface RegistryAuditInput {
  workflows: ReadonlyArray<{ workflowId: string }>;
  schedules: ReadonlyArray<{ scheduleKey: string }>;
  agents: ReadonlyArray<{ agentId: string; toolAllowlist: readonly string[] }>;
  skills: ReadonlyArray<SkillManifestRecord>;
  executableHandlers: ReadonlySet<string>;
  blockedHandlers: Readonly<Record<string, string>>;
  /** Capability-gated handlers (real handler; gates decide at runtime). */
  gatedHandlers?: ReadonlySet<string>;
  /** Separate-path entries (scheduler/HTTP executed, never worker jobs). */
  separatePathHandlers?: ReadonlySet<string>;
  /** Approved capability/tool IDs (canonical: GOVERNED_TOOL_IDS). */
  approvedCapabilities: ReadonlySet<string>;
  /**
   * Approved skill-capability IDs. Skill manifest capabilities
   * (e.g. crm.contact.write) live in a different namespace from governed
   * tools and have no approval registry yet, so the default is empty:
   * every such capability is reported unapproved and the skill stays
   * fail-closed until an owner-approved capability registry exists.
   */
  approvedSkillCapabilities?: ReadonlySet<string>;
}

export function auditRegistryIntegrity(input: RegistryAuditInput): RegistryAuditReport {
  const entries: RegistryAuditEntry[] = [];
  const approvedSkillCapabilities = input.approvedSkillCapabilities ?? new Set<string>();

  const pushCatalogEntry = (kind: "workflow" | "schedule", id: string): void => {
    const handlerStatus = handlerStatusFor(
      id, input.executableHandlers, input.blockedHandlers,
      input.gatedHandlers, input.separatePathHandlers);
    const violations: string[] = [];
    if (handlerStatus === "unregistered") {
      violations.push(`unregistered_handler:${id}`);
    }
    entries.push({
      kind,
      id,
      ownerId: null,
      handlerStatus,
      unapprovedCapabilities: [],
      violations,
      executable: handlerStatus === "executable" && violations.length === 0,
    });
  };

  for (const workflow of input.workflows) pushCatalogEntry("workflow", workflow.workflowId);
  for (const schedule of input.schedules) pushCatalogEntry("schedule", schedule.scheduleKey);

  for (const agent of input.agents) {
    for (const toolId of agent.toolAllowlist) {
      const approved = input.approvedCapabilities.has(toolId);
      entries.push({
        kind: "agent_tool",
        id: toolId,
        ownerId: agent.agentId,
        // A governed tool ID is the registered-handler reference for agents;
        // registration of a live backing is reported separately by
        // manifestToolCoverage/readiness and is not claimed here.
        handlerStatus: approved ? "executable" : "unregistered",
        unapprovedCapabilities: approved ? [] : [toolId],
        violations: approved ? [] : [`unapproved_capability:${toolId}`],
        executable: approved,
      });
    }
  }

  for (const skill of input.skills) {
    const handlerStatus = skill.id
      ? handlerStatusFor(skill.id, input.executableHandlers, input.blockedHandlers,
          input.gatedHandlers, input.separatePathHandlers)
      : "unregistered";
    const unapprovedCapabilities = skill.requiredCapabilities.filter(
      (capability) => !approvedSkillCapabilities.has(capability),
    );
    const violations: string[] = [];
    if (!skill.id) violations.push("missing_skill_id");
    if (handlerStatus === "unregistered") {
      violations.push(`unregistered_handler:${skill.id || "(missing id)"}`);
    }
    for (const capability of unapprovedCapabilities) {
      violations.push(`unapproved_capability:${capability}`);
    }
    entries.push({
      kind: "skill",
      id: skill.id,
      ownerId: null,
      handlerStatus,
      unapprovedCapabilities,
      violations,
      executable: handlerStatus === "executable" && violations.length === 0,
    });
  }

  const failClosed = entries.filter((entry) => !entry.executable);
  const brainRegistry = buildBrainRegistry();
  return {
    brains: brainRegistry.brains,
    brainSummary: brainRegistry.summary,
    entries,
    summary: {
      total: entries.length,
      executable: entries.filter((entry) => entry.executable).length,
      blockedExplicit: entries.filter((entry) => entry.handlerStatus === "blocked_explicit").length,
      capabilityGated: entries.filter((entry) => entry.handlerStatus === "capability_gated").length,
      separatePath: entries.filter((entry) => entry.handlerStatus === "separate_path").length,
      unregistered: entries.filter((entry) => entry.handlerStatus === "unregistered").length,
      withViolations: entries.filter((entry) => entry.violations.length > 0).length,
    },
    failClosed,
  };
}

/**
 * Audit the live in-repo registries. Skill manifest texts are supplied by
 * the caller (filesystem access stays out of this module); pass the contents
 * of skills/<name>/manifest.yaml files.
 */
export function buildDefaultRegistryAudit(
  skillManifestTexts: readonly string[] = [],
): RegistryAuditReport {
  return auditRegistryIntegrity({
    workflows: NATIVE_WORKFLOW_CATALOG,
    schedules: CANONICAL_AUTONOMOUS_SCHEDULES,
    agents: createFullAgentRegistry().list(),
    skills: skillManifestTexts.map(parseSkillManifestYaml),
    executableHandlers: EXECUTABLE_JOB_TYPES,
    blockedHandlers: {},
    gatedHandlers: GATED_JOB_TYPES,
    separatePathHandlers: new Set(SEPARATE_PATH_JOB_TYPES.map((entry) => entry.jobType)),
    approvedCapabilities: new Set(GOVERNED_TOOL_IDS),
  });
}
