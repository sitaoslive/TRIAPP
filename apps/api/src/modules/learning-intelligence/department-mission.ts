/**
 * Departments operate from the same mission, business identity, customer
 * data permissions and financial ledger. The process replicates across
 * businesses without duplicating infrastructure. Atomé customer data, LEX
 * confidential data and personal data never enter Trinity workflows.
 */
export const DEPARTMENT_CHAIN = [
  'opportunity', 'research', 'strategy', 'offer', 'creative', 'content',
  'acquisition', 'sales', 'checkout', 'delivery', 'support', 'retention',
  'analytics', 'finance_reconciliation', 'customer_success', 'learning', 'apex_scale',
] as const;
export type Department = (typeof DEPARTMENT_CHAIN)[number];

const ISOLATED_BUSINESSES = new Set(['atome', 'lex', 'personal']);

export interface MissionContext {
  missionId: string;
  businessId: string;
  businessIdentity: string;
  /** Permission scopes every department shares for this mission. */
  dataPermissions: string[];
  /** Single financial ledger reference for the whole mission. */
  ledgerId: string;
  budgetCents: number;
}

export interface DepartmentAssignment {
  department: Department;
  missionId: string;
  businessId: string;
  dataPermissions: string[];
  ledgerId: string;
}

/** Validate every department shares mission/identity/permissions/ledger. */
export function DepartmentsValidateSharedContext(
  ctx: MissionContext,
  assignments: DepartmentAssignment[],
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (ISOLATED_BUSINESSES.has(ctx.businessId)) reasons.push(`business ${ctx.businessId} is isolated from Trinity workflows`);
  if (!ctx.ledgerId) reasons.push('mission requires a financial ledger reference');
  if (!ctx.dataPermissions.length) reasons.push('mission requires explicit data permissions');
  for (const a of assignments) {
    if (a.missionId !== ctx.missionId) reasons.push(`${a.department}: mission mismatch`);
    if (a.businessId !== ctx.businessId) reasons.push(`${a.department}: business identity mismatch`);
    if (a.ledgerId !== ctx.ledgerId) reasons.push(`${a.department}: ledger mismatch (one ledger per mission)`);
    const extra = a.dataPermissions.filter((p) => !ctx.dataPermissions.includes(p));
    if (extra.length) reasons.push(`${a.department}: permissions exceed mission scope: ${extra.join(',')}`);
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Replicate the department process for another business: same chain and
 * infrastructure, new mission/identity/ledger binding, no copied customer
 * data, isolated businesses refused.
 */
export function DepartmentsReplicateForBusiness(
  template: MissionContext,
  target: { businessId: string; businessIdentity: string; missionId: string; ledgerId: string },
): { ok: boolean; reasons: string[]; assignments: DepartmentAssignment[] } {
  if (ISOLATED_BUSINESSES.has(target.businessId)) {
    return { ok: false, reasons: [`business ${target.businessId} is isolated; replication refused`], assignments: [] };
  }
  if (target.ledgerId === template.ledgerId) {
    return { ok: false, reasons: ['each business needs its own ledger binding'], assignments: [] };
  }
  const assignments = DEPARTMENT_CHAIN.map((department) => ({
    department,
    missionId: target.missionId,
    businessId: target.businessId,
    dataPermissions: [...template.dataPermissions],
    ledgerId: target.ledgerId,
  }));
  return { ok: true, reasons: [], assignments };
}

/** Chain order check: finance reconciles before learning, APEX scales last. */
export function DepartmentsChainOrderValid(sequence: Department[]): boolean {
  const idx = sequence.map((d) => DEPARTMENT_CHAIN.indexOf(d));
  return idx.every((v, i) => i === 0 || v > idx[i - 1]!);
}
