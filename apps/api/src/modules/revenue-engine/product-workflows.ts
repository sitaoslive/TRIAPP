import {
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import {
  getBusinessType,
  type BusinessPriority,
  type BusinessTypeId,
} from "./business-registry.js";
import { assertNonEmpty, cloneRecord } from "./types.js";

/**
 * Governed P1/P2 product workflow definitions + runner (Layer 12).
 *
 * Definitions cover courses, asset licensing, print-on-demand, memberships,
 * affiliate publishing and micro-SaaS provisioning — each mapped to its
 * business-registry type (priority read from the registry, not restated).
 * Sandbox / fail-closed invariants:
 *  - honest state per workflow: sandbox_ready only where the sandbox stages
 *    can actually run; blocked_owner where a live owner gate (membership
 *    billing, micro-SaaS provisioning) is the point of the workflow;
 *  - publish stages never execute here (live publish is an owner gate);
 *  - affiliate stages require a disclosure reference — no disclosure, no
 *    advance; outreach-shaped stages require consent + suppression check;
 *  - membership billing in live mode is always blocked; sandbox billing is
 *    a labeled simulation that charges nothing;
 *  - no auto-action: the runner only validates transitions and gates.
 */

export type WorkflowStageKind =
  | "build"
  | "review"
  | "approval"
  | "disclosure"
  | "outreach"
  | "billing"
  | "provision"
  | "publish";

export type WorkflowGate =
  | "owner_approval"
  | "affiliate_disclosure"
  | "consent_suppression"
  | "license_cleared"
  | "live_billing_blocked"
  | "live_provision_blocked"
  | "live_publish_blocked";

export interface ProductWorkflowStage {
  id: string;
  kind: WorkflowStageKind;
  gates: readonly WorkflowGate[];
}

export type ProductWorkflowState = "sandbox_ready" | "blocked_owner";

export interface ProductWorkflowDefinition {
  id: string;
  businessTypeId: BusinessTypeId;
  priority: BusinessPriority;
  displayName: string;
  honestState: ProductWorkflowState;
  blockedReason: string | null;
  stages: readonly ProductWorkflowStage[];
}

const stage = (
  id: string,
  kind: WorkflowStageKind,
  gates: readonly WorkflowGate[] = [],
): ProductWorkflowStage => ({ id, kind, gates });

function define(
  id: string,
  businessTypeId: BusinessTypeId,
  honestState: ProductWorkflowState,
  blockedReason: string | null,
  stages: readonly ProductWorkflowStage[],
): ProductWorkflowDefinition {
  const type = getBusinessType(businessTypeId);
  const definition: ProductWorkflowDefinition = {
    id,
    businessTypeId,
    priority: type.priority,
    displayName: type.displayName,
    honestState,
    blockedReason,
    stages,
  };
  validateProductWorkflowDefinition(definition);
  return definition;
}

export const PRODUCT_WORKFLOWS: readonly ProductWorkflowDefinition[] = [
  define("courses", "digital_courses", "sandbox_ready", null, [
    stage("curriculum_outline", "build"),
    stage("lesson_production", "build"),
    stage("qa_review", "review"),
    stage("owner_approval", "approval", ["owner_approval"]),
    stage("package", "build"),
    stage("publish", "publish", ["live_publish_blocked"]),
  ]),
  define("asset_licensing", "creative_asset_licensing", "sandbox_ready", null, [
    stage("asset_intake", "build", ["license_cleared"]),
    stage("license_tiers", "build"),
    stage("qa_review", "review"),
    stage("owner_approval", "approval", ["owner_approval"]),
    stage("package", "build"),
    stage("publish", "publish", ["live_publish_blocked"]),
  ]),
  define("print_on_demand", "print_on_demand", "sandbox_ready", null, [
    stage("design_intake", "build", ["license_cleared"]),
    stage("mockup_proof", "build"),
    stage("qa_review", "review"),
    stage("owner_approval", "approval", ["owner_approval"]),
    stage("listing_package", "build"),
    stage("publish", "publish", ["live_publish_blocked"]),
  ]),
  define(
    "memberships",
    "digital_memberships",
    "blocked_owner",
    "live membership billing requires owner payment-provider setup; sandbox simulation only",
    [
      stage("tier_design", "build"),
      stage("content_library", "build"),
      stage("member_outreach", "outreach", ["consent_suppression"]),
      stage("owner_approval", "approval", ["owner_approval"]),
      stage("billing", "billing", ["live_billing_blocked"]),
      stage("publish", "publish", ["live_publish_blocked"]),
    ],
  ),
  define("affiliate", "affiliate_publishing", "sandbox_ready", null, [
    stage("topic_research", "build"),
    stage("content_draft", "build"),
    stage("disclosure", "disclosure", ["affiliate_disclosure"]),
    stage("audience_outreach", "outreach", ["consent_suppression", "affiliate_disclosure"]),
    stage("owner_approval", "approval", ["owner_approval"]),
    stage("publish", "publish", ["live_publish_blocked", "affiliate_disclosure"]),
  ]),
  define(
    "micro_saas",
    "micro_saas",
    "blocked_owner",
    "live tenant provisioning requires owner credentials/infrastructure; sandbox plan only",
    [
      stage("spec", "build"),
      stage("sandbox_build", "build"),
      stage("qa_review", "review"),
      stage("owner_approval", "approval", ["owner_approval"]),
      stage("provision", "provision", ["live_provision_blocked"]),
      stage("publish", "publish", ["live_publish_blocked"]),
    ],
  ),
];

export function getProductWorkflow(id: string): ProductWorkflowDefinition {
  const found = PRODUCT_WORKFLOWS.find((w) => w.id === id);
  if (!found) throw new NotFoundError(`product workflow ${id} not found`);
  return cloneRecord(found);
}

/**
 * Structural governance checks for a definition: unique stages, an owner
 * approval gate before any publish/billing/provision stage, disclosure on
 * affiliate workflows, consent+suppression on outreach-shaped stages.
 */
export function validateProductWorkflowDefinition(
  definition: ProductWorkflowDefinition,
): { ok: true } {
  getBusinessType(definition.businessTypeId);
  if (definition.stages.length === 0) {
    throw new ValidationError(`workflow ${definition.id} has no stages`);
  }
  const ids = new Set<string>();
  let approvalSeen = false;
  for (const s of definition.stages) {
    if (ids.has(s.id)) throw new ValidationError(`workflow ${definition.id} duplicates stage ${s.id}`);
    ids.add(s.id);
    if (s.gates.includes("owner_approval")) approvalSeen = true;
    if ((s.kind === "publish" || s.kind === "billing" || s.kind === "provision") && !approvalSeen) {
      throw new ValidationError(
        `workflow ${definition.id} stage ${s.id} (${s.kind}) has no preceding owner approval gate`,
      );
    }
    if (s.kind === "publish" && !s.gates.includes("live_publish_blocked")) {
      throw new ValidationError(`workflow ${definition.id} publish stage must carry live_publish_blocked`);
    }
    if (s.kind === "outreach" && !s.gates.includes("consent_suppression")) {
      throw new ValidationError(`workflow ${definition.id} outreach stage ${s.id} lacks consent_suppression gate`);
    }
    if (s.kind === "billing" && !s.gates.includes("live_billing_blocked")) {
      throw new ValidationError(`workflow ${definition.id} billing stage must carry live_billing_blocked`);
    }
  }
  if (definition.businessTypeId === "affiliate_publishing") {
    const hasDisclosure = definition.stages.some((s) => s.gates.includes("affiliate_disclosure"));
    if (!hasDisclosure) {
      throw new ValidationError("affiliate workflow requires an affiliate_disclosure gate");
    }
  }
  if (definition.honestState === "blocked_owner" && !definition.blockedReason?.trim()) {
    throw new ValidationError(`workflow ${definition.id} is blocked_owner without a blockedReason`);
  }
  return { ok: true };
}

export interface AdvanceEvidence {
  ownerApprovalRef?: string;
  disclosureRef?: string;
  consentGranted?: boolean | null;
  suppressionChecked?: boolean;
  licenseCleared?: boolean | null;
  /** billing/provision/publish mode; "live" is always blocked in sandbox. */
  mode?: "sandbox" | "live";
}

export interface ProductWorkflowRun {
  workflowId: string;
  businessTypeId: BusinessTypeId;
  honestState: ProductWorkflowState;
  completedStages: string[];
  currentStage: string | null;
  disclosureRef: string | null;
  ownerApprovalRef: string | null;
  /** Sandbox billing/provision simulations charge/provision nothing. */
  chargedMinor: 0;
  verifiedRevenueMinor: 0;
  productionGo: false;
}

export class ProductWorkflowRunner {
  private readonly definition: ProductWorkflowDefinition;
  private readonly completed: string[] = [];
  private disclosureRef: string | null = null;
  private ownerApprovalRef: string | null = null;

  public constructor(workflowId: string) {
    this.definition = getProductWorkflow(workflowId);
  }

  public get run(): ProductWorkflowRun {
    const next = this.definition.stages[this.completed.length];
    return {
      workflowId: this.definition.id,
      businessTypeId: this.definition.businessTypeId,
      honestState: this.definition.honestState,
      completedStages: [...this.completed],
      currentStage: next?.id ?? null,
      disclosureRef: this.disclosureRef,
      ownerApprovalRef: this.ownerApprovalRef,
      chargedMinor: 0,
      verifiedRevenueMinor: 0,
      productionGo: false,
    };
  }

  /**
   * Advance exactly one stage, enforcing order and every gate on it.
   * Gate failures throw and leave the run unmoved (fail-closed).
   */
  public advance(stageId: string, evidence: AdvanceEvidence = {}): ProductWorkflowRun {
    const expected = this.definition.stages[this.completed.length];
    if (!expected) {
      throw new ConflictError(`workflow ${this.definition.id} already finished its sandbox stages`);
    }
    if (stageId !== expected.id) {
      throw new ConflictError(
        `stage order violation in ${this.definition.id}: expected ${expected.id}, got ${stageId}`,
      );
    }
    const mode = evidence.mode ?? "sandbox";
    for (const gate of expected.gates) {
      switch (gate) {
        case "owner_approval": {
          const ref = evidence.ownerApprovalRef?.trim();
          if (!ref) {
            throw new PolicyBlockedError(
              `stage ${stageId} requires an owner approval reference`,
              "APPROVAL_REQUIRED",
            );
          }
          this.ownerApprovalRef = ref;
          break;
        }
        case "affiliate_disclosure": {
          const ref = evidence.disclosureRef?.trim() || this.disclosureRef;
          if (!ref) {
            throw new PolicyBlockedError(
              `affiliate stage ${stageId} blocked: disclosure reference required before advance`,
              "APPROVAL_REQUIRED",
            );
          }
          this.disclosureRef = ref;
          break;
        }
        case "consent_suppression": {
          if (evidence.consentGranted !== true) {
            throw new PolicyBlockedError(
              `outreach stage ${stageId} blocked: consent not granted (fail-closed)`,
              "APPROVAL_REQUIRED",
            );
          }
          if (evidence.suppressionChecked !== true) {
            throw new PolicyBlockedError(
              `outreach stage ${stageId} blocked: suppression list not checked`,
              "RECIPIENT_SUPPRESSED",
            );
          }
          break;
        }
        case "license_cleared": {
          if (evidence.licenseCleared !== true) {
            throw new PolicyBlockedError(
              `stage ${stageId} blocked: license not cleared (fail-closed)`,
              "APPROVAL_REQUIRED",
            );
          }
          break;
        }
        case "live_billing_blocked": {
          if (mode === "live") {
            throw new PolicyBlockedError(
              "membership billing live blocked: owner payment-provider setup required; sandbox simulation only",
              "APPROVAL_REQUIRED",
            );
          }
          break;
        }
        case "live_provision_blocked": {
          if (mode === "live") {
            throw new PolicyBlockedError(
              "micro-SaaS live provisioning blocked: owner credentials/infrastructure required; sandbox plan only",
              "APPROVAL_REQUIRED",
            );
          }
          break;
        }
        case "live_publish_blocked": {
          throw new PolicyBlockedError(
            `publish stage ${stageId} blocked in sandbox: live publish is an owner gate`,
            "APPROVAL_REQUIRED",
          );
        }
      }
    }
    if (evidence.disclosureRef?.trim()) this.disclosureRef = evidence.disclosureRef.trim();
    assertNonEmpty(stageId, "stageId");
    this.completed.push(stageId);
    return this.run;
  }

  /** Auto-action is impossible: stages advance only via gated advance(). */
  public attemptAutoAdvance(): never {
    throw new PolicyBlockedError(
      `auto-advance of ${this.definition.id} is impossible: every stage is gate-checked`,
      "APPROVAL_REQUIRED",
    );
  }
}
