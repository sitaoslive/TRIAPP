/** Machine-readable agent capability contract (owner directive 2026-12-24). */
export interface AgentContract {
  id: string; department: string; version: string;
  capabilities: string[]; permissions: string[]; tools: string[];
  constraints: { businessScope: string; spending: string; publication: string };
  successMetrics: string[];
  escalation: { onBudgetExceeded: string; onQualityFailure: string; onMissingCapability: string };
  history: { successes: number; attempts: number; avgCostCents: number };
}
export const CREATIVE_DIRECTOR_CONTRACT: AgentContract = {
  id: 'creative-director', department: 'creative', version: '1.0.0',
  capabilities: ['creative_strategy', 'art_direction', 'image_generation', 'video_direction', 'brand_quality_control'],
  permissions: ['read_brand_memory', 'create_creative_jobs', 'request_rendering', 'submit_for_approval'],
  tools: ['image_generation', 'video_direction'],
  constraints: { businessScope: 'assigned_business', spending: 'mission_budget', publication: 'policy_controlled' },
  successMetrics: ['creative_quality', 'conversion_impact', 'production_cost', 'delivery_reliability'],
  escalation: { onBudgetExceeded: 'finance', onQualityFailure: 'sentinel', onMissingCapability: 'nexus' },
  history: { successes: 0, attempts: 0, avgCostCents: 0 },
};
export function CompanyBrainValidateContract(c: AgentContract): string[] {
  const errors: string[] = [];
  if (!c.id || !c.department || !c.version) errors.push('id/department/version required');
  if (!c.capabilities.length) errors.push('capabilities required');
  if (!c.successMetrics.length) errors.push('successMetrics required');
  if (c.constraints.businessScope === 'all') errors.push('business scope must not be unrestricted');
  return errors;
}
export interface AgentTask { capability: string; tools?: string[]; business: string; budgetCents: number }
/** Select by historical success, capability fit, tools, expected cost, suitability. */
export function CompanyBrainSelectAgent(agents: AgentContract[], task: AgentTask): AgentContract | undefined {
  const eligible = agents.filter((a) => a.capabilities.includes(task.capability)
    && (task.tools ?? []).every((t) => a.tools.includes(t))
    && a.history.avgCostCents <= task.budgetCents);
  const score = (a: AgentContract): number => {
    const rate = a.history.attempts ? a.history.successes / a.history.attempts : 0.5;
    const costScore = task.budgetCents ? 1 - a.history.avgCostCents / task.budgetCents : 0;
    return rate * 0.5 + costScore * 0.3 + Math.min(a.capabilities.length, 5) * 0.04;
  };
  return eligible.sort((x, y) => score(y) - score(x))[0];
}
export interface Delegation { from: AgentContract; to: AgentContract; task: AgentTask; depth: number; maxDepth: number }
/** Agents may delegate subtasks only within authorization + resource limits. */
export function CompanyBrainCanDelegate(d: Delegation): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (d.depth >= d.maxDepth) reasons.push('delegation depth exceeded');
  if (!d.to.capabilities.includes(d.task.capability)) reasons.push('delegate lacks capability');
  if (d.task.budgetCents <= 0) reasons.push('no budget allocated');
  if (d.to.history.avgCostCents > d.task.budgetCents) reasons.push('expected cost exceeds delegated budget');
  if (!d.from.permissions.some((p) => p.startsWith('create_') || p === 'delegate')) reasons.push('delegator lacks delegation permission');
  return { ok: reasons.length === 0, reasons };
}
