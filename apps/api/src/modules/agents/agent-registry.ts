import { AgentManifestSchema, type AgentManifest } from "@triapp/contracts";
import { ConflictError, NotFoundError } from "../../errors/app-error.js";

/**
 * Prompt 02 Sections 34–35: Validated Agent Manifest Registry & 5 Canonical Core Agents.
 */
export const CORE_AGENT_MANIFESTS: readonly AgentManifest[] = [
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-apex-omni",
    name: "APEX",
    mission: "Executive intent understanding, mission prioritization, and strategic planning",
    responsibility:
      "Decompose owner objectives into bounded projects and missions without bypassing Financial Governor or approvals",
    toolAllowlist: ["mission.propose", "memory.query", "project.plan"],
    maxAutonomyLevel: 3,
    maxCostCentsPerRun: 200,
    maxTurns: 15,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-trinity-personal",
    name: "TRINITY",
    mission: "Private owner personal assistance and operational coordination in Personal HQ",
    responsibility:
      "Prepare owner daily briefings while keeping Personal HQ strictly isolated from commercial and client workspaces",
    toolAllowlist: ["memory.query", "memory.store", "briefing.prepare"],
    maxAutonomyLevel: 2,
    maxCostCentsPerRun: 100,
    maxTurns: 10,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-nexus-orchestrator",
    name: "NEXUS",
    mission: "Deterministic durable mission orchestration, leases, retries, and recovery",
    responsibility:
      "Manage persistent job leases, heartbeats, transactional outbox delivery, and budget-gated execution",
    toolAllowlist: ["nexus.job.submit", "nexus.job.lease", "nexus.heartbeat.record"],
    maxAutonomyLevel: 3,
    maxCostCentsPerRun: 500,
    maxTurns: 25,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-sentinel-verifier",
    name: "SENTINEL",
    mission: "Independent verification, security inspection, and quality gate enforcement",
    responsibility:
      "Verify deliverable contracts, file integrity, and test evidence; block acceptance on any critical defect",
    toolAllowlist: ["sentinel.inspect", "audit.read", "asset.verify"],
    maxAutonomyLevel: 2,
    maxCostCentsPerRun: 100,
    maxTurns: 15,
  }),
  AgentManifestSchema.parse({
    schemaVersion: 1,
    agentId: "agent-finance-governor",
    name: "FINANCE",
    mission: "Financial interpretation, budget governance, and exact P&L reconciliation",
    responsibility:
      "Enforce USD $5/day prepaid-only spending ceiling and reconcile verified payments, refunds, fees, and costs",
    toolAllowlist: ["finance.policy.read", "finance.pnl.compute", "finance.reconcile"],
    maxAutonomyLevel: 2,
    maxCostCentsPerRun: 50,
    maxTurns: 10,
  }),
];

/**
 * Section 05: Autonomous Commercial Department — 15 Logical Specialist Roles.
 * Allocated dynamically on demand (never permanently running dedicated servers).
 */
export const COMMERCIAL_DEPARTMENT_MANIFESTS: readonly AgentManifest[] = [
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-commercial-director", name: "Commercial Intelligence Director", mission: "Identify profitable commercial strategies and coordinate sales missions", responsibility: "Prioritize validated commercial opportunities under APEX and FINANCE ceilings", toolAllowlist: ["acquisition.markets", "acquisition.pilot", "mission.propose"], maxAutonomyLevel: 2, maxCostCentsPerRun: 100, maxTurns: 12 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-market-research", name: "Market Research Agent", mission: "Identify relevant industries, products, customer problems, and buying signals", responsibility: "Evaluate market categories using verified evidence without fabricating demand", toolAllowlist: ["acquisition.markets", "memory.query"], maxAutonomyLevel: 2, maxCostCentsPerRun: 50, maxTurns: 10 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-business-discovery", name: "Business Discovery Agent", mission: "Discover eligible businesses from permitted sources with provenance", responsibility: "Collect deduplicated business records only from authorized APIs and allowlisted Apify actors", toolAllowlist: ["acquisition.prospect.upsert", "apify.approved.run"], maxAutonomyLevel: 2, maxCostCentsPerRun: 50, maxTurns: 10 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-brand-analyst", name: "Brand Analyst", mission: "Analyze visual identity, brand consistency, existing content, and opportunities", responsibility: "Generate Brand Intelligence Packs separating verified facts from hypotheses", toolAllowlist: ["acquisition.brand-pack"], maxAutonomyLevel: 2, maxCostCentsPerRun: 50, maxTurns: 8 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-qualification", name: "Qualification Agent", mission: "Score prospects using explainable 7-weight rubric and hard disqualifiers", responsibility: "Assign Tiers A/B/C/DISQUALIFIED without overriding hard policy restrictions", toolAllowlist: ["acquisition.prospect.score", "acquisition.business-case"], maxAutonomyLevel: 2, maxCostCentsPerRun: 25, maxTurns: 6 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-creative-strategist", name: "Creative Strategist", mission: "Design original campaigns aligned with customer objectives", responsibility: "Draft creative briefs and storyboards without copying protected works", toolAllowlist: ["cinema.campaign.plan", "acquisition.brand-pack"], maxAutonomyLevel: 2, maxCostCentsPerRun: 75, maxTurns: 10 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-creative-preview", name: "Creative Preview Agent", mission: "Produce controlled private demonstrations for qualified Tier A prospects", responsibility: "Generate labeled speculative previews strictly within per-opportunity budgets", toolAllowlist: ["acquisition.preview.create", "cinema.image.generate"], maxAutonomyLevel: 1, maxCostCentsPerRun: 100, maxTurns: 8 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-sales-copywriter", name: "Sales Copywriter", mission: "Create relevant, accurate, and professional commercial messages", responsibility: "Draft personalized B2B outreach using real Trinity identity without hype", toolAllowlist: ["acquisition.eligibility.check", "memory.query"], maxAutonomyLevel: 1, maxCostCentsPerRun: 40, maxTurns: 8 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-crm-ghl", name: "CRM Agent", mission: "Maintain authorized GHL records and relationship history", responsibility: "Synchronize GHL contacts and pipeline stages without creating echo loops", toolAllowlist: ["ghl.sync.register", "acquisition.stage.transition"], maxAutonomyLevel: 2, maxCostCentsPerRun: 20, maxTurns: 8 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-proposal-architect", name: "Proposal Architect", mission: "Create branded proposals using approved offers and verified pricing", responsibility: "Generate private proposals respecting margin floors and revision limits", toolAllowlist: ["acquisition.offer.recommend", "skill.proposal.invoke"], maxAutonomyLevel: 1, maxCostCentsPerRun: 75, maxTurns: 10 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-sales-conversion", name: "Sales Conversion Agent", mission: "Coordinate authorized follow-up, discovery calls, and next actions", responsibility: "Prepare discovery briefings and classify responses while honoring opt-outs immediately", toolAllowlist: ["acquisition.discovery.briefing", "acquisition.response.classify"], maxAutonomyLevel: 1, maxCostCentsPerRun: 40, maxTurns: 8 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-production-director", name: "Production Director", mission: "Convert verified paid engagements into durable Cinema Studio production missions", responsibility: "Activate production only after cryptographic payment verification", toolAllowlist: ["nexus.job.submit", "cinema.scene.schedule"], maxAutonomyLevel: 2, maxCostCentsPerRun: 150, maxTurns: 12 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-customer-success", name: "Customer Success Agent", mission: "Coordinate delivery manifests, revisions, feedback, retention, and referrals", responsibility: "Verify SHA-256 deliverables, scoped revisions, and authorized portfolio consent", toolAllowlist: ["acquisition.delivery.manifest", "acquisition.feedback.record", "acquisition.portfolio.register"], maxAutonomyLevel: 2, maxCostCentsPerRun: 40, maxTurns: 8 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-revenue-analyst", name: "Revenue Analyst", mission: "Measure contribution profit, unit economics, CAC, and 7-day pilot progress", responsibility: "Report verified ledger financials honestly with undefined CAC at zero customers", toolAllowlist: ["acquisition.unit-economics", "acquisition.pilot", "finance.pnl.compute"], maxAutonomyLevel: 2, maxCostCentsPerRun: 25, maxTurns: 6 }),
  AgentManifestSchema.parse({ schemaVersion: 1, agentId: "agent-quality-inspector", name: "Independent Quality Inspector", mission: "Independently evaluate commercial previews, proposals, and deliverables", responsibility: "Enforce 90/100 rubric and hard-failure gates prior to external release", toolAllowlist: ["sentinel.inspect", "asset.verify"], maxAutonomyLevel: 2, maxCostCentsPerRun: 50, maxTurns: 8 }),
];

export class AgentManifestRegistry {
  private readonly manifests = new Map<string, AgentManifest>();

  public constructor(initial: readonly AgentManifest[] = CORE_AGENT_MANIFESTS) {
    for (const manifest of initial) {
      this.register(manifest);
    }
  }

  public register(raw: unknown): AgentManifest {
    const parsed = AgentManifestSchema.parse(raw);
    if (this.manifests.has(parsed.agentId)) {
      throw new ConflictError(`Duplicate agent manifest ID: ${parsed.agentId}`);
    }
    this.manifests.set(parsed.agentId, parsed);
    return parsed;
  }

  public get(agentId: string): AgentManifest {
    const found = this.manifests.get(agentId);
    if (!found) {
      throw new NotFoundError(`Agent manifest not found: ${agentId}`);
    }
    return found;
  }

  public list(): AgentManifest[] {
    return [...this.manifests.values()];
  }

  public isToolAllowed(agentId: string, toolName: string): boolean {
    const manifest = this.get(agentId);
    return manifest.toolAllowlist.includes(toolName);
  }
}

/** Core + commercial department manifests (20 agents). Commercial tools that
 * are not registered stay blocked in runtime readiness — never fake-run. */
export function createFullAgentRegistry(): AgentManifestRegistry {
  return new AgentManifestRegistry([...CORE_AGENT_MANIFESTS, ...COMMERCIAL_DEPARTMENT_MANIFESTS]);
}
