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
export const PAUSED_BUSINESSES = ["petwise", "telegram-course", "the-unqualified", "trinity-ai", "trinity-market", "trinity-os", "trinity-intelligence", "trinity-creator", "character-universe", "future-and-form", "beyond-known"] as const;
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
  const top = scored[0]?.score ?? 0;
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

/**
 * Phase 3: cross-registry organization. Departments, businesses, phases,
 * ownership and evaluation ladder as executable contracts tied to the agent
 * registry — no placeholder departments, accountable != oversight, business
 * phase consistent with isolation verdicts, promotion requires evidence.
 */
export type Phase = "authored" | "connected" | "tested" | "deployed" | "verified" | "commercially_proven";
export const PHASE_LADDER: Phase[] = ["authored", "connected", "tested", "deployed", "verified", "commercially_proven"];

export interface DepartmentContract {
  id: string; accountable: string; oversight: string; kpi: string; hard_gate: string; phase: Phase;
}
export const DEPARTMENTS: DepartmentContract[] = ([

  ["executive","MUSE","SENTINEL","highest-value mission selected with evidence","no bypass of quality/finance/risk veto"],
  ["strategy","MUSE","SENTINEL","portfolio decisions with kill/scale criteria","no new venture without demand evidence"],
  ["research","NEXUS","SENTINEL","evidence-backed demand findings","facts separated from hypotheses"],
  ["acquisition","NEXUS","SENTINEL","qualified consented leads","consent + suppression before any outreach"],
  ["marketing","NEXUS","SENTINEL","qualified demand per channel","exact-batch approval before publishing"],
  ["advertising","NEXUS","FINANCE","cost per qualified outcome","USD 5/day prepaid cap, no auto top-up"],
  ["branding","NEXUS","SENTINEL","brand consistency score","flagship QA >=95, zero critical defects"],
  ["creative","NEXUS","SENTINEL","independent creative QA pass rate","story-first, unique hero, producer never scorer"],
  ["cinema","NEXUS","SENTINEL","retention and completion quality","video stop until stills wow and owner lifts"],
  ["social","NEXUS","SENTINEL","saves/shares per post","one post one keyword one CTA, EN-first"],
  ["growth","NEXUS","FINANCE","conversion lift with sample discipline","no kill/scale on underpowered samples"],
  ["offers","MUSE","FINANCE","offer margin and take rate","market-checked price before offering"],
  ["sales","NEXUS","FINANCE","collected revenue and forecast accuracy","no outbound without exact approval"],
  ["partnerships","NEXUS","FINANCE","partner-sourced collected revenue","written consent and disclosure before promotion"],
  ["product","MUSE","SENTINEL","promise alignment and certification state","no traffic to uncertified purchase journey"],
  ["customer","NEXUS","SENTINEL","delivery success and refund rate","exactly-once entitlement, kind refund path"],
  ["financial","FINANCE","SENTINEL","verified net profit by business","synthetic/test revenue never counts as real"],
  ["engineering","NEXUS","SENTINEL","CI-green merges and recovery proof","merge only CI green exact head"],
  ["learning","HERMES","SENTINEL","measured improvement after learning","promotion only on measured improvement"],
  ["security","SENTINEL","MUSE","unauthorized actions rejected","least privilege, secrets never in repo/chat"],
] as Array<[string, string, string, string, string]>).map(([id, accountable, oversight, kpi, hard_gate]) => ({ id, accountable, oversight, kpi, hard_gate, phase: "authored" as Phase }));

export interface BusinessContract {
  id: string; status: "active" | "paused" | "walled"; phase: Phase; next_gate: string; owner_department: string;
}
export const BUSINESSES: BusinessContract[] = [
  { id: "trinity-studio", status: "active", phase: "authored", next_gate: "repair /book and certify premium delivery", owner_department: "sales" },
  { id: "trinity-to-start", status: "active", phase: "authored", next_gate: "GHL attachment readback + claim alignment + independent QA", owner_department: "product" },
  { id: "trinity-action-lab", status: "active", phase: "authored", next_gate: "tier differentiation proof vs TO START", owner_department: "product" },
  { id: "affiliate-highlevel", status: "active", phase: "authored", next_gate: "disclosed placement in exact approved batch", owner_department: "partnerships" },
  { id: "affiliate-beehiiv", status: "active", phase: "authored", next_gate: "owner payout onboarding then disclosed placement", owner_department: "partnerships" },
  { id: "petwise", status: "paused", phase: "authored", next_gate: "owner unpause after first verified sale", owner_department: "product" },
  { id: "telegram-course", status: "paused", phase: "authored", next_gate: "owner unpause after first verified sale", owner_department: "product" },
  { id: "the-unqualified", status: "paused", phase: "authored", next_gate: "owner unpause + flagship proof >=95", owner_department: "cinema" },
  { id: "trinity-ai", status: "paused", phase: "authored", next_gate: "verify existing AI agent offer and sandbox provisioning", owner_department: "product" },
  { id: "trinity-market", status: "paused", phase: "authored", next_gate: "validate first-party product rights and delivery", owner_department: "product" },
  { id: "trinity-os", status: "paused", phase: "authored", next_gate: "verify industry tenant isolation and onboarding", owner_department: "engineering" },
  { id: "trinity-intelligence", status: "paused", phase: "authored", next_gate: "verify source provenance and research delivery", owner_department: "research" },
  { id: "trinity-creator", status: "paused", phase: "authored", next_gate: "verify metered generation and credit reconciliation", owner_department: "creative" },
  { id: "character-universe", status: "paused", phase: "authored", next_gate: "verify original character continuity and voice rights", owner_department: "cinema" },
  { id: "future-and-form", status: "paused", phase: "authored", next_gate: "verify rights and factual concept disclosures", owner_department: "creative" },
  { id: "beyond-known", status: "paused", phase: "authored", next_gate: "verify documentary sourcing and rights", owner_department: "research" },
  { id: "personal", status: "walled", phase: "authored", next_gate: "never enters business workflows", owner_department: "executive" },
  { id: "lex", status: "walled", phase: "authored", next_gate: "independent; sanitized authorized summaries only", owner_department: "executive" },
  { id: "atome", status: "walled", phase: "authored", next_gate: "independent; owner exact approval only", owner_department: "executive" },
];

/** Ownership map: one accountable owner per canonical area; no orphan areas. */
export const OWNERSHIP: Record<string, string> = {
  "apps/api/src/modules/enterprise-native": "engineering",
  "intelligence/agents": "learning",
  "departments": "executive",
  "docs/enterprise": "executive",
  "BUSINESSES.yaml": "strategy",
  "CAPABILITIES.yaml": "engineering",
  "OWNERSHIP.yaml": "executive",
  "INTEGRATIONS.yaml": "engineering",
  "SKILLS.yaml": "learning",
  "scripts/master-structure-verify.mjs": "security",
};

export interface CrossRegistryValidation { ok: boolean; errors: string[]; departments: number; businesses: number; agentsCovered: number; }

/** Cross-check departments/businesses/ownership against agent packs. */
export function validateCrossRegistry(agents: AgentPack[]): CrossRegistryValidation {
  const errors: string[] = [];
  const deptIds = new Set(DEPARTMENTS.map((d) => d.id));
  if (deptIds.size !== DEPARTMENTS.length) errors.push("duplicate department contract");
  const kpis = new Set<string>(); const gates = new Set<string>();
  for (const d of DEPARTMENTS) {
    if (d.accountable === d.oversight) errors.push(`${d.id}: accountable equals oversight`);
    if (kpis.has(d.kpi)) errors.push(`${d.id}: templated KPI`); kpis.add(d.kpi);
    if (gates.has(d.hard_gate)) errors.push(`${d.id}: templated hard gate`); gates.add(d.hard_gate);
    if (!PHASE_LADDER.includes(d.phase)) errors.push(`${d.id}: unknown phase ${d.phase}`);
  }
  const covered = new Set<string>();
  for (const a of agents) {
    if (!deptIds.has(a.department)) errors.push(`${a.id}: department ${a.department} has no contract`);
    else covered.add(a.department);
  }
  for (const id of deptIds) if (!covered.has(id)) errors.push(`department ${id} has no agents`);
  for (const b of BUSINESSES) {
    const verdict = checkBusiness(b.id);
    if (b.status === "active" && !verdict.allowed) errors.push(`${b.id}: active but isolation rejects`);
    if (b.status !== "active" && verdict.allowed) errors.push(`${b.id}: ${b.status} but isolation allows`);
    if (!deptIds.has(b.owner_department)) errors.push(`${b.id}: owner department missing`);
    if (b.phase === "commercially_proven") errors.push(`${b.id}: commercial proof requires verified revenue evidence`);
  }
  for (const [area, owner] of Object.entries(OWNERSHIP)) {
    if (!deptIds.has(owner)) errors.push(`${area}: owner ${owner} is not a department`);
  }
  return { ok: errors.length === 0, errors, departments: DEPARTMENTS.length, businesses: BUSINESSES.length, agentsCovered: agents.length };
}

/** Phase promotion: one rung at a time, evidence required, never self-approved. */
export function promotePhase(current: Phase, target: Phase, evidence: string, approver: string, producer: string): { ok: boolean; reason: string } {
  if (PHASE_LADDER.indexOf(target) !== PHASE_LADDER.indexOf(current) + 1) return { ok: false, reason: "phase promotion must advance exactly one rung" };
  if (!evidence || evidence.trim().length < 10) return { ok: false, reason: "promotion requires concrete evidence reference" };
  if (approver === producer) return { ok: false, reason: "producer cannot approve own promotion" };
  if (target === "commercially_proven" && !/revenue|sale|payment/i.test(evidence)) return { ok: false, reason: "commercial proof requires verified revenue evidence" };
  return { ok: true, reason: `promoted ${current} -> ${target} on evidence` };
}
