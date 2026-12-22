/**
 * Studio and mission records as the screens need them. These shapes are a PROPOSAL for tickets BT-02, BT-03 and
 * BT-04: no TRIAPP route is known to return them yet, so nothing here is in api.ts or the action map. When the
 * contract arrives, map the real replies onto these types (or change them) in one place: useStudio.ts.
 */
export type Kind = "image" | "video" | "cover" | "other";

export interface Brief {
  kind: Kind; forWhat: string; goal: string; audience: string; message: string;
  tone: string[]; mustInclude: string; mustAvoid: string;
}

export const EMPTY_BRIEF: Brief = { kind: "image", forWhat: "", goal: "", audience: "", message: "", tone: [], mustInclude: "", mustAvoid: "" };

export const WIZARD_STEPS = 4;

/** Whether the owner has given enough on a step to move on. The last step is the review. */
export function stepReady(step: number, brief: Brief): boolean {
  if (step === 0) return brief.forWhat.trim().length > 0;
  if (step === 1) return brief.goal.trim().length > 0 && brief.audience.trim().length > 0;
  return true;
}

export function parseBrief(raw: string | null): Brief {
  if (!raw) return EMPTY_BRIEF;
  try {
    const value = JSON.parse(raw) as Partial<Brief>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      kind: value.kind === "video" || value.kind === "cover" || value.kind === "other" ? value.kind : "image",
      forWhat: text(value.forWhat), goal: text(value.goal), audience: text(value.audience), message: text(value.message),
      tone: Array.isArray(value.tone) ? value.tone.filter((t): t is string => typeof t === "string") : [],
      mustInclude: text(value.mustInclude), mustAvoid: text(value.mustAvoid),
    };
  } catch {
    return EMPTY_BRIEF;
  }
}

const WORDS = {
  es: {
    open: "Crea un proyecto creativo en Studio.", kind: "Tipo", forWhat: "Para", goal: "Objetivo", audience: "Público",
    message: "Mensaje", tone: "Tono", include: "Debe incluir", avoid: "Evitar",
    close: "Prepara tres direcciones de concepto para que yo elija. No produzcas ni gastes nada sin mi aprobación.",
    kinds: { image: "imágenes", video: "vídeo", cover: "portada", other: "otro" },
  },
  en: {
    open: "Create a creative project in Studio.", kind: "Type", forWhat: "For", goal: "Goal", audience: "Audience",
    message: "Message", tone: "Tone", include: "Must include", avoid: "Avoid",
    close: "Prepare three concept directions for me to choose from. Do not produce or spend anything without my approval.",
    kinds: { image: "images", video: "video", cover: "cover", other: "other" },
  },
} as const;

/** The brief as the words sent to APEX. Empty answers are left out rather than sent as blanks. */
export function briefToCommand(brief: Brief, language: "es" | "en"): string {
  const w = WORDS[language];
  const lines: [string, string][] = [
    [w.kind, w.kinds[brief.kind]], [w.forWhat, brief.forWhat], [w.goal, brief.goal], [w.audience, brief.audience],
    [w.message, brief.message], [w.tone, brief.tone.join(", ")], [w.include, brief.mustInclude], [w.avoid, brief.mustAvoid],
  ];
  return [w.open, ...lines.filter(([, value]) => value.trim()).map(([label, value]) => `${label}: ${value.trim()}`), w.close].join("\n");
}

export interface Concept { id: string; title: string; direction: string; palette: string[]; imageKey?: string; imageUrl?: string; chosen: boolean }

export interface Criterion { name: string; score: number; max: number }

/** An independent inspection of one exact file. Without one, no score exists. */
export interface QualityEvidence {
  inspector: string; inspected: string; inspectedHash: string; inspectedAt: string;
  verdict: "passed" | "failed"; criteria: Criterion[]; criticalDefects: string[];
}

export interface AssetVersion {
  id: string; version: number; note: string; contentHash: string; createdAt: string;
  imageKey?: string; imageUrl?: string; quality: QualityEvidence | null; decision: "none" | "approved" | "rejected";
}

export interface Asset { id: string; title: string; versions: AssetVersion[] }

export type Stage = "brief" | "concepts" | "production" | "review" | "approved";

export interface StudioProject {
  id: string; name: string; forWhat: string; kind: Kind; stage: Stage; updatedAt: string;
  brief: { goal: string; audience: string; message: string };
  concepts: Concept[]; assets: Asset[];
}

export type Gate = "ready" | "decided" | "no_evidence" | "other_file" | "failed" | "critical_defects";

/**
 * Whether a version may be approved. It may only when an inspection exists, was made on this exact file, passed,
 * and found no critical defect. Anything else stops the approval and says why.
 */
export function reviewGate(version: Pick<AssetVersion, "contentHash" | "quality" | "decision">): Gate {
  if (version.decision !== "none") return "decided";
  const q = version.quality;
  if (!q) return "no_evidence";
  if (q.inspectedHash !== version.contentHash) return "other_file";
  if (q.criticalDefects.length > 0) return "critical_defects";
  if (q.verdict !== "passed") return "failed";
  return "ready";
}

/** The inspection's total out of 100, from its own criteria. Null when it scored nothing: never a made-up number. */
export function overallScore(evidence: QualityEvidence | null): number | null {
  if (!evidence) return null;
  const valid = evidence.criteria.filter((c) => c.max > 0 && c.score >= 0 && c.score <= c.max);
  if (valid.length === 0 || valid.length !== evidence.criteria.length) return null;
  const max = valid.reduce((sum, c) => sum + c.max, 0);
  return Math.round((valid.reduce((sum, c) => sum + c.score, 0) / max) * 100);
}

export type MissionStatus = "queued" | "running" | "waiting_approval" | "blocked" | "completed" | "failed";
export type StepStatus = "done" | "running" | "waiting" | "blocked" | "failed";

export interface MissionStep { title: string; status: StepStatus }

export interface Mission {
  id: string; title: string; status: MissionStatus; agent: string; description?: string | null; startedAt: string; finishedAt?: string | null;
  steps: MissionStep[]; costCents: number | null; artifactHash?: string | null; inspection?: "passed" | "failed" | null;
  blockedReason?: string | null; approvalId?: string | null;
}

export function missionProgress(mission: Pick<Mission, "steps">): { done: number; total: number } {
  return { done: mission.steps.filter((s) => s.status === "done").length, total: mission.steps.length };
}

/** What needs the owner comes first, then what is moving, then what has ended. Order inside a group is kept. */
export function groupMissions<M extends Pick<Mission, "status">>(missions: M[]): { needsYou: M[]; inProgress: M[]; finished: M[] } {
  return {
    needsYou: missions.filter((m) => m.status === "waiting_approval" || m.status === "blocked"),
    inProgress: missions.filter((m) => m.status === "running" || m.status === "queued"),
    finished: missions.filter((m) => m.status === "completed" || m.status === "failed"),
  };
}

/**
 * "Completed" is the worker's word. The result counts as verified only when there is a file to point at and an
 * independent inspection passed it; otherwise it is finished but unchecked.
 */
export function missionOutcome(mission: Pick<Mission, "status" | "artifactHash" | "inspection">): "open" | "failed" | "verified" | "unverified" {
  if (mission.status === "failed" || mission.inspection === "failed") return mission.status === "completed" || mission.status === "failed" ? "failed" : "open";
  if (mission.status !== "completed") return "open";
  return mission.artifactHash && mission.inspection === "passed" ? "verified" : "unverified";
}

/**
 * What is sent to APEX to summarise a mission: its title, status and description, and nothing else. The request asks
 * for a summary only; TRIAPP's advisory mode has no tools and cannot act on it.
 */
export function missionSummaryRequest(mission: Pick<Mission, "title" | "status" | "description">, language: "es" | "en"): string {
  const es = language === "es";
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
  const description = mission.description?.trim();
  const lines = [
    es ? "Resume esta misión en dos o tres frases claras para su dueño. No ejecutes nada ni propongas acciones nuevas." : "Summarise this mission in two or three plain sentences for its owner. Do not carry anything out or propose new actions.",
    `${es ? "Título" : "Title"}: ${clip(mission.title.trim(), 300)}`,
    `${es ? "Estado" : "Status"}: ${mission.status}`,
    description ? `${es ? "Descripción" : "Description"}: ${clip(description, 1400)}` : (es ? "Descripción: no hay." : "Description: none."),
  ];
  return lines.join("\n");
}
