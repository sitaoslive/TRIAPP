import { ValidationError, PolicyBlockedError } from "../../errors/app-error.js";

/**
 * GOV-001: Deterministic Policy Engine
 *
 * Maps (actor, action, resource, env) → approval requirement and enforcement rules.
 * Default-deny: any action not explicitly whitelisted is rejected.
 * Integrates with budget enforcement and approval workflows.
 */

export type WorkspaceRole = "viewer" | "member" | "admin" | "owner";
export type Environment = "development" | "staging" | "production";
export type ActionScope = "read" | "write" | "execute" | "delete" | "admin";

export interface PolicyContext {
  workspaceId: string;
  actorUserId: string;
  actorRole: WorkspaceRole;
  action: string; // e.g., "tool.invoke", "data.export", "settings.modify"
  resourceType: string; // e.g., "tool", "workspace", "user"
  resourceId?: string;
  estimatedCostCents?: number;
  environment: Environment;
  now?: Date;
}

export interface PolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string;
  riskLevel: "low" | "medium" | "high" | "critical";
}

/**
 * Policy rule: maps (role, action, resourceType) → decision
 */
export interface PolicyRule {
  id: string;
  name: string;
  roleRequirement: WorkspaceRole | WorkspaceRole[];
  actionPattern: string; // wildcard: "tool.*", "data.*", exact: "tool.invoke"
  resourceTypePattern: string;
  environments: Environment[]; // empty = all environments
  requiresApproval: boolean;
  costThresholdCents?: number; // actions exceeding this cost require approval regardless
  riskLevel: "low" | "medium" | "high" | "critical";
  metadata?: Record<string, unknown>;
}

export class PolicyEngine {
  private readonly rules: Map<string, PolicyRule> = new Map();
  private readonly defaultRules: PolicyRule[];

  public constructor() {
    // Build default deny-by-default rules + whitelist of safe operations
    this.defaultRules = this.buildDefaultRules();
  }

  /**
   * Register a new policy rule
   */
  public registerRule(rule: PolicyRule): void {
    if (!rule.id.trim() || !rule.name.trim()) {
      throw new ValidationError("rule.id and rule.name are required");
    }
    if (this.rules.has(rule.id)) {
      throw new ValidationError(`Policy rule already registered: ${rule.id}`);
    }
    this.rules.set(rule.id, rule);
  }

  /**
   * Evaluate policy context against registered rules.
   * Default-deny: if no matching rule found or all rules reject, return denied.
   */
  public evaluatePolicy(context: PolicyContext): PolicyDecision {
    const now = context.now ?? new Date();
    const allRules = [...this.defaultRules, ...this.rules.values()];

    // Find matching rules: role + action pattern + resource pattern + environment
    const matchingRules = allRules.filter((rule) => {
      // Role check
      const roleMatch = Array.isArray(rule.roleRequirement)
        ? rule.roleRequirement.includes(context.actorRole)
        : rule.roleRequirement === context.actorRole;
      if (!roleMatch) return false;

      // Action pattern match
      if (!this.patternMatches(context.action, rule.actionPattern)) return false;

      // Resource type pattern match
      if (!this.patternMatches(context.resourceType, rule.resourceTypePattern)) return false;

      // Environment check: empty means all environments are allowed
      if (rule.environments.length > 0 && !rule.environments.includes(context.environment)) {
        return false;
      }

      return true;
    });

    // If no matching rules, default deny
    if (matchingRules.length === 0) {
      return {
        allowed: false,
        requiresApproval: false,
        reason: `No matching policy rule for action '${context.action}' on resource '${context.resourceType}' by ${context.actorRole}`,
        riskLevel: "critical",
      };
    }

    // Check all matching rules: if any rule is strict (high/critical risk), enforce it
    const criticalRule = matchingRules.find(
      (r) => r.riskLevel === "critical" || r.riskLevel === "high",
    );
    if (criticalRule) {
      return {
        allowed: true,
        requiresApproval: criticalRule.requiresApproval,
        reason: `Policy rule '${criticalRule.name}' applies`,
        riskLevel: criticalRule.riskLevel,
      };
    }

    // Otherwise, use the first (most specific) matching rule
    const rule = matchingRules[0]!;

    // Cost-based approval escalation: if cost exceeds threshold, require approval
    let requiresApproval = rule.requiresApproval;
    if (
      context.estimatedCostCents !== undefined &&
      rule.costThresholdCents !== undefined &&
      context.estimatedCostCents > rule.costThresholdCents
    ) {
      requiresApproval = true;
    }

    return {
      allowed: true,
      requiresApproval,
      reason: `Policy rule '${rule.name}' allows action`,
      riskLevel: rule.riskLevel,
    };
  }

  /**
   * Match action/resource patterns: supports wildcards (e.g., "tool.*")
   */
  private patternMatches(value: string, pattern: string): boolean {
    if (pattern === "*") return true;
    if (pattern === value) return true;
    // Wildcard: "tool.*" matches "tool.invoke", "tool.create", etc.
    if (pattern.endsWith(".*")) {
      const prefix = pattern.slice(0, -2); // Remove ".*"
      return value.startsWith(prefix + ".");
    }
    return false;
  }

  /**
   * Build default policy rules: deny-by-default with safe operations whitelisted
   */
  private buildDefaultRules(): PolicyRule[] {
    return [
      // ========== READ OPERATIONS (Low Risk) ==========
      {
        id: "policy-read-data",
        name: "Allow read operations (all roles)",
        roleRequirement: ["viewer", "member", "admin", "owner"],
        actionPattern: "data.read",
        resourceTypePattern: "*",
        environments: [],
        requiresApproval: false,
        riskLevel: "low",
      },
      {
        id: "policy-audit-read",
        name: "Allow audit log access (admin+)",
        roleRequirement: ["admin", "owner"],
        actionPattern: "audit.read",
        resourceTypePattern: "*",
        environments: [],
        requiresApproval: false,
        riskLevel: "low",
      },

      // ========== MEMBER WRITE OPERATIONS (Medium Risk) ==========
      {
        id: "policy-tool-invoke-low-cost",
        name: "Allow low-cost tool invocation (members, <10¢)",
        roleRequirement: ["member", "admin", "owner"],
        actionPattern: "tool.invoke",
        resourceTypePattern: "tool",
        environments: [],
        requiresApproval: false,
        costThresholdCents: 10, // Cost escalation above 10¢
        riskLevel: "medium",
      },
      {
        id: "policy-workspace-settings-member",
        name: "Allow member to modify personal settings",
        roleRequirement: ["member", "admin", "owner"],
        actionPattern: "settings.modify",
        resourceTypePattern: "user_preferences",
        environments: [],
        requiresApproval: false,
        riskLevel: "low",
      },

      // ========== ADMIN WRITE OPERATIONS (High Risk) ==========
      {
        id: "policy-workspace-settings-admin",
        name: "Restrict workspace settings to admin+ (requires approval for critical changes)",
        roleRequirement: ["admin", "owner"],
        actionPattern: "settings.modify",
        resourceTypePattern: "workspace",
        environments: [],
        requiresApproval: true, // Always require approval for workspace config
        riskLevel: "high",
      },
      {
        id: "policy-user-management",
        name: "Allow user management (admin+ only)",
        roleRequirement: ["admin", "owner"],
        actionPattern: "user.manage",
        resourceTypePattern: "user",
        environments: [],
        requiresApproval: true,
        riskLevel: "high",
      },

      // ========== OWNER-ONLY OPERATIONS (Critical Risk) ==========
      {
        id: "policy-delete-workspace",
        name: "Delete workspace (owner only, critical)",
        roleRequirement: ["owner"],
        actionPattern: "workspace.delete",
        resourceTypePattern: "workspace",
        environments: [],
        requiresApproval: true,
        riskLevel: "critical",
      },
      {
        id: "policy-budget-policy-modify",
        name: "Modify budget policy (owner only, critical)",
        roleRequirement: ["owner"],
        actionPattern: "budget.modify_policy",
        resourceTypePattern: "budget_policy",
        environments: [],
        requiresApproval: true,
        riskLevel: "critical",
      },
      {
        id: "policy-emergency-halt",
        name: "Trigger emergency halt (owner only, critical)",
        roleRequirement: ["owner"],
        actionPattern: "control.emergency_halt",
        resourceTypePattern: "emergency_control",
        environments: [],
        requiresApproval: false, // Emergency halt must NOT require approval (immediate action needed)
        riskLevel: "critical",
      },

      // ========== DATA EXPORT (High Risk) ==========
      {
        id: "policy-data-export",
        name: "Export workspace data (admin+ only, requires approval)",
        roleRequirement: ["admin", "owner"],
        actionPattern: "data.export",
        resourceTypePattern: "*",
        environments: [],
        requiresApproval: true,
        riskLevel: "high",
      },

      // ========== PRODUCTION RESTRICTIONS (Critical Risk) ==========
      {
        id: "policy-production-paid-execute",
        name: "Restrict high-cost actions in production (approval required)",
        roleRequirement: ["member", "admin", "owner"],
        actionPattern: "tool.invoke",
        resourceTypePattern: "tool",
        environments: ["production"],
        requiresApproval: true,
        costThresholdCents: 50, // All paid actions in prod require approval
        riskLevel: "critical",
      },
    ];
  }
}

/**
 * Convenience function: evaluate and enforce a policy decision
 * Throws PolicyBlockedError if action is not allowed
 */
export function enforcePolicy(context: PolicyContext, engine: PolicyEngine): PolicyDecision {
  const decision = engine.evaluatePolicy(context);

  if (!decision.allowed) {
    throw new PolicyBlockedError(
      decision.reason,
      "AUTHORIZATION_DENIED",
      403,
    );
  }

  return decision;
}
