/** How far the server's own end-to-end journeys have been proven. Counts only; nothing here judges the release. */
export interface Journey { journeyId: string; title: string; status: string; verificationMethod: string; blockerReason: string | null }

const RANK: Record<string, number> = { failed: 0, externally_blocked: 1, unverified: 2, static_verified: 3, sandbox_verified: 3, live_verified: 4, physical_device_verified: 4 };

export function releaseSummary<J extends Journey>(journeys: J[]) {
  const of = (...statuses: string[]) => journeys.filter((j) => statuses.includes(j.status)).length;
  return {
    total: journeys.length,
    proven: of("live_verified", "physical_device_verified"),
    /** Rehearsed is not proven: a sandbox pass or a code reading says nothing about the live service. */
    rehearsed: of("static_verified", "sandbox_verified"),
    failed: of("failed"), blocked: of("externally_blocked"), unverified: of("unverified"),
    /** What needs the owner first: failed, then blocked, then unchecked; an unknown status sorts with unchecked. */
    ordered: journeys.map((j, i) => ({ j, i })).sort((a, b) => (RANK[a.j.status] ?? 2) - (RANK[b.j.status] ?? 2) || a.i - b.i).map((x) => x.j),
  };
}
