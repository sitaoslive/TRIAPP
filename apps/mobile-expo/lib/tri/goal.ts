import type { Params } from "./i18n";

/**
 * The path to the owner's goal, worked out only from what the server reports: its own milestone ladder, its own
 * readiness judgement and its own release gate. Nothing here estimates, forecasts or fills a gap: a reading that
 * did not arrive is named in `missing`, and anything that depends on it stays null.
 */
export const GOAL_MONTHLY_CENTS = 50_000_000;

export interface GoalMilestone {
  id: string; label: string; targetMonthlyProfitCents: number; currentVerifiedProfitCents: number; remainingGapCents: number;
  achieved: boolean; aspirationalOnly: boolean; nextRecommendedAction: string;
}
export interface GoalReadings {
  milestones: GoalMilestone[] | null;
  readiness: Record<string, string> | null;
  gate: { approvedForProduction: boolean; blockingReasons: string[] } | null;
}
export interface Blocker {
  title: string; params?: Params;
  /** The title is the server's own sentence and is shown as sent. */
  raw: boolean;
  source: string; route: string;
  /** In plain words, why this one sits where it does in the order. */
  why: string;
}
export interface GoalPath {
  next: GoalMilestone | null;
  reached: number | null; total: number | null;
  /** Progress on the server's own USD 500,000 milestone; null when the server reports no such milestone. */
  goal: { profitCents: number; targetCents: number; share: number } | null;
  blocker: Blocker | null;
  /** What else is in the way after the first, in the same order. */
  others: Blocker[];
  /** Readings that did not arrive, in plain words. */
  missing: string[];
}

export const areaName = (dimension: string) => dimension.replace(/Readiness$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

/**
 * Everything in the way, most serious first, from the server's readings: every area the server marks blocked, then
 * every reason its release gate gives, then every area it has not verified, then the action it recommends for the
 * next milestone. Each one says in plain words why it sits where it does, so the order is never a mystery.
 */
export function blockers(r: GoalReadings, next: GoalMilestone | null): Blocker[] {
  const out: Blocker[] = [];
  const areas = Object.entries(r.readiness ?? {});
  for (const [area, state] of areas) {
    if (state === "BLOCKED") out.push({ title: "TRIAPP marks {area} as blocked", params: { area: areaName(area) }, raw: false, source: "Commercial readiness", route: "/wealth", why: "A blocked area stops everything after it, so it comes first." });
  }
  if (r.gate && !r.gate.approvedForProduction) {
    for (const reason of r.gate.blockingReasons) out.push({ title: reason, raw: true, source: "Release gate", route: "/release", why: "TRIAPP will not do real, paid work until its own release checks pass." });
  }
  for (const [area, state] of areas) {
    if (state === "UNVERIFIED") out.push({ title: "TRIAPP has not checked {area} yet", params: { area: areaName(area) }, raw: false, source: "Commercial readiness", route: "/wealth", why: "Nothing is blocked, but this has not been proved to work yet." });
  }
  if (next?.nextRecommendedAction) out.push({ title: next.nextRecommendedAction, raw: true, source: "Wealth centre", route: "/wealth", why: "Nothing is in the way. This is the step TRIAPP recommends for the next milestone." });
  return out;
}

/** The single thing in the way: the first of `blockers`. */
export function currentBlocker(r: GoalReadings, next: GoalMilestone | null): Blocker | null {
  return blockers(r, next)[0] ?? null;
}

export function goalPath(r: GoalReadings): GoalPath {
  const ladder = r.milestones ? [...r.milestones].sort((a, b) => a.targetMonthlyProfitCents - b.targetMonthlyProfitCents) : null;
  const next = ladder?.find((m) => !m.achieved) ?? null;
  const top = ladder?.find((m) => m.targetMonthlyProfitCents === GOAL_MONTHLY_CENTS) ?? null;
  const usable = top !== null && Number.isFinite(top.currentVerifiedProfitCents);
  const inWay = blockers(r, next);
  const missing = [
    ...(r.milestones === null ? ["Milestones"] : []), ...(r.readiness === null ? ["Readiness"] : []), ...(r.gate === null ? ["Release gate"] : []),
  ];
  return {
    next,
    reached: ladder ? ladder.filter((m) => m.achieved).length : null,
    total: ladder ? ladder.length : null,
    goal: usable ? { profitCents: top.currentVerifiedProfitCents, targetCents: top.targetMonthlyProfitCents, share: Math.max(0, Math.min(1, top.currentVerifiedProfitCents / top.targetMonthlyProfitCents)) } : null,
    blocker: inWay[0] ?? null,
    others: inWay.slice(1),
    missing,
  };
}
