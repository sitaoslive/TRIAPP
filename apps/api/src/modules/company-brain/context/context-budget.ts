import type { MemoryRecord } from './context-isolation.js';
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
export function selectWithinBudget<T extends MemoryRecord>(ranked: T[], maxTokens: number): T[] {
  const out: T[] = []; let used = 0;
  for (const r of ranked) { const t = estimateTokens(r.text); if (used + t <= maxTokens) { out.push(r); used += t; } }
  return out;
}
