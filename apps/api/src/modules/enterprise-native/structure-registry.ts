/**
 * Perfect-structure phase 2: executable enterprise structure registry.
 *
 * Phase 1 (PR #102) declared 20 departments, 123 agents, businesses and
 * capabilities as registry data, with every agent still
 * `planned / pending_differentiated_authoring`. This module makes that
 * structure executable: differentiated agent packs are validated for real
 * differentiation (unique mission + deliverable, hard gate, KPI, independent
 * evaluation), objectives route to the smallest effective department set,
 * business isolation fails closed for walled worlds, and pack evaluation
 * refuses producer self-certification.
 *
 * Honest states: authored != connected != tested != deployed !=
 * independently verified != commercially proven. Production NO-GO.
 */

export interface AgentPack {
  id: string;
  department: string;
  status: string;
  mission: string;
  deliverable: string;
  kpi: string;
  hard_gate: string;
  implementation: string;
  implementation_module: string;
  inputs: string[];
  evaluation: {
    producer_never_scorer: boolean;
    rubric: string;
    minimum_sample: string;
    critical_fail_overrides_score: boolean;
  };
  escalation: string;
  pack: string;
}

export interface StructureValidation {
  ok: boolean;
  errors: string[];
  agents: number;
  departments: number;
  uniqueMissions: number;
  uniqueDeliverables: number;
}

const REQUIRED_FIELDS: Array<keyof AgentPack> = [
  "id", "department", "status", "mission", "deliverable", "kpi",
  "hard_gate", "implementation", "implementation_module", "escalation", "pack",
];

/** Validate differentiated packs; templated duplicates are defects. */
export function validateAgentRegistry(agents: AgentPack[]): StructureValidation {
  const errors: string[] = [];
  const ids = new Set<string>();
  const missions = new Map<string, string>();
  const deliverables = new Map<string, string>();
  const departments = new Set<string>();
  for (const a of agents) {
    departments.add(a.department);
    if (ids.has(a.id)) errors.push(`duplicate agent id ${a.id}`);
    ids.add(a.id);
    for (const f of REQUIRED_FIELDS) {
      if (!a[f] || String(a[f]).trim().length < 2) errors.push(`${a.id}: missing ${f}`);
    }
    if (a.status === "planned" || a.pack === "pending_differentiated_authoring") {
      errors.push(`${a.id}: still placeholder pack`);
    }
    const m = a.mission.trim().toLowerCase();
    if (missions.has(m)) errors.push(`templated mission: ${a.id} duplicates ${missions.get(m)}`);
    missions.set(m, a.id);
    const d = a.deliverable.trim().toLowerCase();
    if (deliverables.has(d)) errors.push(`templated deliverable: ${a.id} duplicates ${deliverables.get(d)}`);
    deliverables.set(d, a.id);
    if (!a.evaluation?.producer_never_scorer) errors.push(`${a.id}: producer may self-certify`);
    if (!a.evaluation?.critical_fail_overrides_score) errors.push(`${a.id}: critical fail must override score`);
    if (!a.inputs?.length) errors.push(`${a.id}: no declared inputs`);
  }
  return {
    ok: errors.length === 0,
    errors,
    agents: agents.length,
    departments: departments.size,
    uniqueMissions: missions.size,
    uniqueDeliverables: deliverables.size,
  };
}

export const WALLED_WORLDS = ["personal", "lex", "atome", "atomé"] as const;
export const PAUSED_BUSINESSES = ["petwise", "telegram-course", "the-unqualified"] as const;
export const ACTIVE_BUSINESSES = [
  "trinity-studio", "trinity-to-start", "trinity-action-lab",
  "affiliate-highlevel", "affiliate-beehiiv",
] as const;

export type BusinessVerdict =
  | { allowed: true; status: "active" }
  | { allowed: false; status: "walled" | "paused" | "unknown"; reason: string };

/** Business isolation: walled/paused/unknown fail closed. */
export function checkBusiness(business: string): BusinessVerdict {
  const b = business.trim().toLowerCase();
  if ((WALLED_WORLDS as readonly string[]).includes(b)) {
    return { allowed: false, status: "walled", reason: `${business} never enters Trinity business workflows` };
  }
  if ((PAUSED_BUSINESSES as readonly string[]).includes(b)) {
    return { allowed: false, status: "paused", reason: `${business} paused until first verified sale / owner authorization` };
  }
  if ((ACTIVE_BUSINESSES as readonly string[]).includes(b)) return { allowed: true, status: "active" };
  return { allowed: false, status: "unknown", reason: `unknown business ${business}; fail closed` };
}

const DEPT_SIGNALS: Record<string, string[]> = {
  acquisition: ["lead", "prospect", "icp", "consent", "qualify"],
  advertising: ["ad", "ads", "media buy", "campaign spend", "attribution"],
  branding: ["brand", "identity", "logo", "positioning", "voice"],
  cinema: ["video", "film", "script", "storyboard", "voiceover", "reel"],
  creative: ["image", "hero", "design", "photo", "3d", "motion"],
  customer: ["support", "onboarding", "refund", "retention", "delivery", "customer"],
  engineering: ["bug", "api", "database", "deploy", "code", "booking link", "fix"],
  executive: ["strategy decision", "prioritize", "approve", "mission"],
  financial: ["revenue", "margin", "profit", "budget", "ledger", "cost"],
  growth: ["conversion", "experiment", "funnel", "landing", "growth"],
  learning: ["skill", "prompt", "benchmark", "knowledge", "model"],
  marketing: ["marketing", "copy", "email", "seo", "campaign"],
  offers: ["offer", "pricing", "price", "upsell", "value proposition"],
  partnerships: ["affiliate", "creator", "partner", "marketplace", "commission"],
  product: ["product", "certify", "promise", "tier", "roadmap"],
  research: ["research", "market", "competitor", "demand", "trend"],
  sales: ["sell", "sales", "close", "proposal", "objection", "follow-up"],
  security: ["security", "privacy", "permission", "compliance", "incident"],
  social: ["instagram", "tiktok", "youtube", "linkedin", "social", "publish"],
  strategy: ["new business", "venture", "portfolio", "opportunity"],
};

export interface RouteResult {
  departments: string[];
  escalate: boolean;
  reason: string;
}

/**
 * Smallest effective workflow: a booking-link fix routes to
 * engineering+quality(security review of change)+executive only when signals
 * demand it; a new business routes broadly. Ambiguity escalates, never guesses.
 */
export function routeObjective(objective: string, business: string): RouteResult {
  const verdict = checkBusiness(business);
  if (!verdict.allowed) return { departments: [], escalate: true, reason: verdict.reason };
  const text = ` ${objective.toLowerCase()} `;
  const scored = Object.entries(DEPT_SIGNALS)
    .map(([dept, signals]) => ({
      dept,
      score: signals.filter((s) => text.includes(s)).length,
    }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.dept.localeCompare(b.dept));
  if (scored.length === 0) {
    return { departments: [], escalate: true, reason: "no department signal; escalate to executive" };
  }
  if (text.includes("new business") || text.includes("venture")) {
    return {
      departments: Object.keys(DEPT_SIGNALS).sort(),
      escalate: false,
      reason: "new venture requires full enterprise workflow",
    };
  }
  const top = scored[0].score;
  const chosen = scored.filter((r) => r.score >= Math.max(1, top - 1)).map((r) => r.dept);
  // Quality/risk oversight joins customer-facing or gated work.
  if (/\b(publish|sell|price|pricing|refund|deploy|spend)\b/.test(text) && !chosen.includes("security")) {
    chosen.push("security");
  }
  return { departments: chosen, escalate: false, reason: `smallest effective set from ${scored.length} signalled departments` };
}

export interface PackEvaluation {
  score: number;
  verdict: "pass" | "rework" | "reject";
  critical: string[];
}

/** Evaluate one pack; critical defects override any score. */
export function evaluatePack(pack: AgentPack, scorer: string): PackEvaluation {
  const critical: string[] = [];
  if (scorer === pack.id) critical.push("producer cannot score own pack");
  if (!pack.hard_gate) critical.push("missing hard gate");
  if (!pack.evaluation?.producer_never_scorer) critical.push("self-certification allowed");
  if (pack.pack === "pending_differentiated_authoring") critical.push("placeholder pack");
  let score = 0;
  if (pack.mission.length >= 30) score += 25;
  if (pack.deliverable.length >= 20) score += 25;
  if (pack.kpi.length >= 15) score += 20;
  if (pack.inputs.length >= 3) score += 15;
  if (pack.escalation.length >= 20) score += 15;
  if (critical.length) return { score, verdict: "reject", critical };
  return { score, verdict: score >= 85 ? "pass" : score >= 60 ? "rework" : "reject", critical };
}

/** Computed dashboard from registry records; never hand-totaled. */
export function structureDashboard(agents: AgentPack[]) {
  const byDepartment: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const a of agents) {
    byDepartment[a.department] = (byDepartment[a.department] ?? 0) + 1;
    byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
  }
  const v = validateAgentRegistry(agents);
  return {
    agents: v.agents,
    departments: v.departments,
    uniqueMissions: v.uniqueMissions,
    uniqueDeliverables: v.uniqueDeliverables,
    valid: v.ok,
    errors: v.errors,
    byDepartment,
    byStatus,
    commerciallyProven: 0,
    note: "authored packs; commercial proof requires verified customer outcomes",
  };
}
