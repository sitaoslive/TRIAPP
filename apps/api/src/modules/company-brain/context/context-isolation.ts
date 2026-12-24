export type BusinessScope = 'trinity' | 'atome' | 'lex' | 'personal' | (string & {});
export type Sensitivity = 'public' | 'internal' | 'customer' | 'confidential' | 'personal';
export interface MemoryRecord {
  id: string; business: BusinessScope; sensitivity: Sensitivity; text: string;
  tags?: string[]; createdAt: number; expiresAt?: number; authority?: number;
  source?: string; embedding?: number[];
}
export interface AccessRequest { business: BusinessScope; purpose: string; permissions?: string[] }
/**
 * Permanent isolation rule (owner directive 2026-12-24): Atomé customer data
 * never enters Trinity marketing workflows; LEX confidential legal data and
 * personal data never cross into any other business. Fail closed.
 */
export function CompanyBrainCanAccess(record: MemoryRecord, req: AccessRequest): boolean {
  if (record.business === req.business) return true;
  if (record.sensitivity === 'public') return true;
  // Cross-business: customer/confidential/personal records never cross.
  if (record.sensitivity !== 'internal') return false;
  // Even internal cross-business needs an explicit scoped permission.
  return (req.permissions ?? []).includes(`read:${record.business}:internal`);
}
export function CompanyBrainFilterAccessible(records: MemoryRecord[], req: AccessRequest): MemoryRecord[] {
  return records.filter((r) => CompanyBrainCanAccess(r, req));
}
export function CompanyBrainAssertNoCrossContamination(records: MemoryRecord[], req: AccessRequest): void {
  const leaked = records.filter((r) => !CompanyBrainCanAccess(r, req));
  if (leaked.length > 0) throw new Error(`context isolation violation: ${leaked.map((r) => r.id).join(',')}`);
}
