import type { MemoryRecord } from '../context/context-isolation.js';
export const isExpired = (r: MemoryRecord, now = Date.now()): boolean => Boolean(r.expiresAt && r.expiresAt <= now);
export const freshOnly = (rs: MemoryRecord[], now = Date.now()): MemoryRecord[] => rs.filter((r) => !isExpired(r, now));
