import { ValidationError } from "../../errors/app-error.js";
import type { EmergencyControlsService } from "../control/emergency-controls.js";
import type { JarvisCommandRouter } from "../jarvis/command-router.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type SpecialistTeamId =
  | "research"
  | "commercial"
  | "creative"
  | "engineering"
  | "art"
  | "product";

export const SPECIALIST_TEAMS: Record<SpecialistTeamId, readonly string[]> = {
  research: [
    "market_researcher",
    "competitor_analyst",
    "opportunity_hunter",
    "customer_intelligence_analyst",
  ],
  commercial: [
    "sales_strategist",
    "lead_qualification_specialist",
    "proposal_specialist",
    "funnel_specialist",
    "customer_success_specialist",
  ],
  creative: [
    "creative_director",
    "brand_guardian",
    "scriptwriter",
    "storyboard_specialist",
    "image_producer",
    "video_producer",
    "editor",
    "carousel_designer",
    "social_strategist",
  ],
  engineering: [
    "software_architect",
    "coding_executor",
    "integration_engineer",
    "database_engineer",
    "android_engineer",
    "qa_engineer",
    "security_engineer",
    "devops_engineer",
  ],
  art: [
    "art_director",
    "storytelling_specialist",
    "3d_engineering_specialist",
    "manufacturing_specialist",
    "art_commercial_strategist",
  ],
  product: [
    "product_strategist",
    "digital_product_designer",
    "content_specialist",
    "packaging_specialist",
    "launch_strategist",
  ],
};

export interface DelegationAssignment {
  workspaceId: string;
  projectId: string;
  missionId: string;
  team: SpecialistTeamId;
  role: string;
  objective: string;
  budgetCapCents: number;
  delegationDepth: number;
  maxDelegationDepth?: number;
  acceptanceCriteria: string[];
  evidenceRequirements: string[];
}

export interface ValidatedDelegation {
  accepted: true;
  team: SpecialistTeamId;
  role: string;
  delegationDepth: number;
  budgetCapCents: number;
}

/**
 * Prompt 03 Sections 46–47: On-Demand Specialist Agent Team Delegation.
 * Validates role membership, bounded delegation depth, USD $5/day cap, and emergency halts.
 */
export class SpecialistDelegationService {
  private readonly workspaces: WorkspaceService;
  private readonly emergency: EmergencyControlsService;

  public constructor(workspaces: WorkspaceService, emergency: EmergencyControlsService) {
    this.workspaces = workspaces;
    this.emergency = emergency;
  }

  public async validateAssignment(
    actorUserId: string,
    assignment: DelegationAssignment,
  ): Promise<ValidatedDelegation> {
    await this.workspaces.assertWorkspaceAccess(assignment.workspaceId, actorUserId, "admin");
    await this.emergency.assertNotHalted([
      { scopeType: "global_autonomous_missions", scopeId: "global" },
      { scopeType: "workspace", scopeId: assignment.workspaceId },
    ]);

    const roles = SPECIALIST_TEAMS[assignment.team];
    if (!roles || !roles.includes(assignment.role)) {
      throw new ValidationError(
        `Role '${assignment.role}' is not valid for specialist team '${assignment.team}'`,
      );
    }
    const maxDepth = assignment.maxDelegationDepth ?? 2;
    if (assignment.delegationDepth < 0 || assignment.delegationDepth > maxDepth) {
      throw new ValidationError(
        `Delegation depth ${assignment.delegationDepth} exceeds maximum allowed depth (${maxDepth})`,
      );
    }
    if (assignment.budgetCapCents < 0 || assignment.budgetCapCents > 500) {
      throw new ValidationError("Delegation budgetCapCents must be within USD $5/day (0..500 cents)");
    }
    if (assignment.acceptanceCriteria.length === 0 || assignment.evidenceRequirements.length === 0) {
      throw new ValidationError("acceptanceCriteria and evidenceRequirements are required");
    }

    return {
      accepted: true,
      team: assignment.team,
      role: assignment.role,
      delegationDepth: assignment.delegationDepth,
      budgetCapCents: assignment.budgetCapCents,
    };
  }
}

export interface EvalCase {
  id: string;
  command: string;
  expectedIntent: string;
  expectedLanguage: "es" | "en";
}

export interface EvalReport {
  datasetVersion: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  results: Array<{ id: string; passed: boolean; actualIntent: string; actualLanguage: string }>;
}

/**
 * Prompt 03 Section 50: Deterministic Versioned Agent Evaluation Runner.
 */
export class AgentEvaluationRunner {
  private readonly jarvis: JarvisCommandRouter;

  public constructor(jarvis: JarvisCommandRouter) {
    this.jarvis = jarvis;
  }

  public async runBenchmark(params: {
    datasetVersion: string;
    workspaceId: string;
    actorUserId: string;
    cases: readonly EvalCase[];
  }): Promise<EvalReport> {
    const results: EvalReport["results"] = [];
    let passedCases = 0;

    for (const c of params.cases) {
      const res = await this.jarvis.execute({
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        command: c.command,
      });
      const passed = res.intent === c.expectedIntent && res.language === c.expectedLanguage;
      if (passed) passedCases += 1;
      results.push({
        id: c.id,
        passed,
        actualIntent: res.intent,
        actualLanguage: res.language,
      });
    }

    const totalCases = params.cases.length;
    return {
      datasetVersion: params.datasetVersion,
      totalCases,
      passedCases,
      failedCases: totalCases - passedCases,
      passRate: totalCases > 0 ? Math.round((passedCases / totalCases) * 1000) / 1000 : 1,
      results,
    };
  }
}
