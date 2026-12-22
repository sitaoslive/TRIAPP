import type { Blocker, GoalMilestone } from "./goal";
import { type Lesson, openLessons, readAdjustment } from "./learning";

/**
 * What APEX puts forward on its own. Every proposal is something the server already said: a priority in its
 * briefing, the step it recommends for the next milestone, or a change one of its lessons proposes. The phone adds
 * nothing of its own and carries nothing out: a proposal can only be opened, or talked through with APEX.
 */
export interface Proposal {
  id: string;
  title: string; params?: Record<string, string | number>;
  /** The title is the server's own words. */
  raw: boolean;
  detail: string | null;
  source: string;
  /** Where the owner can look; null when there is no screen for it. */
  route: string | null;
  /** A question placed in the message box for the owner to send, or change, or delete. Never sent by itself. */
  ask: string;
}

export interface ProposalReadings {
  priorities: { rank: number; kind: string; title: string; rationale?: string | null }[] | null;
  next: GoalMilestone | null;
  blocker: Blocker | null;
  lessons: Lesson[] | null;
}

const PRIORITY_ROUTE: Record<string, string> = {
  governance: "/approvals", approvals: "/approvals", revenue: "/selling", commercial: "/selling", finance: "/finance",
  integrity: "/health", mission: "/missions", missions: "/missions",
};
export const MAX_PROPOSALS = 5;

const fill = (title: string, params: Record<string, string | number>) => title.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? ""));

export function proposals(r: ProposalReadings): Proposal[] {
  const out: Proposal[] = [];
  const seen = new Set<string>();
  const add = (p: Proposal) => {
    const key = (p.raw ? p.title : fill(p.title, p.params ?? {})).trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };
  for (const p of [...(r.priorities ?? [])].sort((x, y) => x.rank - y.rank).slice(0, 3)) {
    add({ id: `priority:${p.rank}:${p.title}`, title: p.title, raw: true, detail: p.rationale ?? null, source: "APEX briefing", route: PRIORITY_ROUTE[p.kind] ?? null, ask: `Tell me more about this priority and what you need from me: ${p.title}` });
  }
  const step = r.next?.nextRecommendedAction;
  if (step && r.next) {
    add({ id: `milestone:${r.next.id}`, title: step, raw: true, detail: r.next.label, source: "Wealth centre", route: "/wealth", ask: `How would we do this, step by step, and what would it cost: ${step}` });
  }
  for (const l of openLessons(r.lessons)) {
    const change = readAdjustment(l.proposedAction);
    add({ id: `lesson:${l.id}`, title: change.title, params: change.params, raw: false, detail: l.lessonLearned, source: "What APEX learned", route: "/learning", ask: `You learned this: ${l.lessonLearned} What would change if we used it?` });
  }
  return out.slice(0, MAX_PROPOSALS);
}
