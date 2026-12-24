export interface Provenance { source: string; retrievedAt: number; verifiedBy?: string }
export const CompanyBrainHasProvenance = (p?: Provenance): boolean => Boolean(p?.source && p.retrievedAt > 0);
