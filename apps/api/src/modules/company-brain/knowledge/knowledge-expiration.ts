import type { MemoryRecord } from '../context/context-isolation.js';
export const CompanyBrainIsExpired = (r: MemoryRecord, now = Date.now()): boolean => Boolean(r.expiresAt && r.expiresAt <= now);
export const CompanyBrainFreshOnly = (rs: MemoryRecord[], now = Date.now()): MemoryRecord[] => rs.filter((r) => !CompanyBrainIsExpired(r, now));
