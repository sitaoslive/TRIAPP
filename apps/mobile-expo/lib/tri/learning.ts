/**
 * What TRIAPP has learned from outcomes it verified. The learning itself runs on the server: this only reads its
 * records and puts each proposed change into plain words. Nothing is learned, scored or applied on the phone.
 */
export interface Lesson {
  id: string; sourceDomain: string; outcome: string; status: string; observation: string; lessonLearned: string;
  proposedAction: string; evidenceRef: string; createdAt: string;
}

export interface Adjustment { title: string; params: Record<string, string | number> }

/**
 * The change a lesson proposes, in plain words. The server stores it as a small structured note with one of four
 * kinds; anything else is shown exactly as the server wrote it.
 */
export function readAdjustment(proposedAction: string): Adjustment {
  try {
    const parsed = JSON.parse(proposedAction) as { kind?: unknown; value?: unknown; scope?: unknown };
    const value = typeof parsed.value === "string" ? parsed.value.trim() : "";
    const scope = typeof parsed.scope === "string" && parsed.scope.trim() ? parsed.scope.trim() : "everything";
    if (value) {
      if (parsed.kind === "prompt_hint") return { title: "Change how it writes for {scope}: {value}", params: { scope, value } };
      if (parsed.kind === "routing_preference") return { title: "Use {value} for {scope}", params: { scope, value } };
      if (parsed.kind === "price_floor_cents" && /^\d+$/.test(value)) return { title: "Never price {scope} below {amount}", params: { scope, cents: Number(value) } };
      if (parsed.kind === "workflow_gate") return { title: "Add a check to {scope}: {value}", params: { scope, value } };
    }
  } catch { /* not structured: shown as written */ }
  return { title: "{text}", params: { text: proposedAction.trim() || "No change proposed" } };
}

export const LESSON_STATE: Record<string, { label: string; tone: "good" | "accent" | "neutral" | "bad" }> = {
  recorded: { label: "Noted as evidence", tone: "neutral" },
  skill_proposed: { label: "Proposed as a new skill", tone: "accent" },
  applied: { label: "In use now", tone: "good" },
  rejected_policy: { label: "Refused by TRIAPP's rules", tone: "bad" },
};

/** Lessons whose change is still only a proposal: the ones APEX can bring to the owner. */
export const openLessons = (lessons: Lesson[] | null): Lesson[] => (lessons ?? []).filter((l) => l.status === "recorded" || l.status === "skill_proposed");

/** How many lessons there are in each state; null when the list did not arrive. */
export function lessonCounts(lessons: Lesson[] | null): { total: number; applied: number; open: number; refused: number } | null {
  if (lessons === null) return null;
  return {
    total: lessons.length, applied: lessons.filter((l) => l.status === "applied").length,
    open: openLessons(lessons).length, refused: lessons.filter((l) => l.status === "rejected_policy").length,
  };
}
