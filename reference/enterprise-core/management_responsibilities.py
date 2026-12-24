"""Logical management responsibilities — NOT new agents.

Eight management responsibilities (sales, customer, financial, engineering,
knowledge, innovation, quality, risk) implemented as a registry + router over
EXISTING capabilities (Muse executive, NEXUS execution, SENTINEL veto,
FINANCE governor, HERMES memory/consent, Business Brain) and EXISTING skills
on disk. Dispatch creates persistent missions in the existing MissionEngine;
gated actions fail closed without exact approval; KPIs require evidence and
synthetic/test values never count as real (REG-012). No network/outbound.
"""
import os, time
from enterprise_core import GateError, MissionEngine, route_specialist_scored

EXISTING_CAPABILITIES = {"MUSE", "NEXUS", "SENTINEL", "FINANCE", "HERMES", "BUSINESS_BRAIN"}
# Businesses with isolation walls; personal/LEX/Atome never enter business dispatch.
BUSINESSES = {"trinity_to_start", "trinity_action_lab", "trinity_studio", "petwise",
              "telegram_course", "the_unqualified", "alpha_vision"}
WALLED_OFF = {"personal", "lex", "atome"}
GATED_ACTIONS = ["publish", "spend", "outbound", "send dm", "deploy production",
                 "delete", "live payment", "charge customer", "activate ads"]

RESPONSIBILITIES = {
 "sales": {
  "scope": "Qualification, conversion and follow-up",
  "accountable": "NEXUS", "oversight": "MUSE",
  "skills": ["sales_qualification_intelligence", "consent_first_selling_automation",
             "sales-enablement", "client_acquisition_intelligence", "revops"],
  "kpis": ["qualified_rate", "conversion_rate", "followup_sla_hours", "pipeline_value_cents"],
  "gates": ["consent+suppression before outbound", "exact-batch approval for sends",
            "no unconsented prospect import"],
  "evidence": ["crm_stage_readback", "consent_record", "conversion_event"],
  "keywords": ["qualify", "qualification", "conversion", "follow-up", "follow up",
               "pipeline", "lead scoring", "close deal", "sales"]},
 "customer": {
  "scope": "Delivery, satisfaction, support and retention",
  "accountable": "NEXUS", "oversight": "HERMES",
  "skills": ["onboarding", "churn-prevention", "customer-research", "emails", "referrals"],
  "kpis": ["delivery_exactly_once_rate", "support_first_response_hours",
           "refund_rate", "retention_rate", "satisfaction_score"],
  "gates": ["delivery only after verified payment+attachment (REG-006)",
            "refund revokes entitlement", "per-business+language consent isolation"],
  "evidence": ["delivery_readback", "support_trace", "refund_reconciliation"],
  "keywords": ["delivery", "deliver product", "support ticket", "retention",
               "churn", "onboarding", "satisfaction", "refund customer"]},
 "financial": {
  "scope": "Revenue, expenses, margins and profitability",
  "accountable": "FINANCE", "oversight": "SENTINEL",
  "skills": ["verified_revenue_loop", "pricing", "analytics", "attribution"],
  "kpis": ["verified_revenue_cents", "expenses_cents", "contribution_margin_pct",
           "net_profit_cents", "daily_spend_vs_cap_cents"],
  "gates": ["USD 5/day prepaid cap, no auto top-up", "test/synthetic never revenue (REG-012)",
            "unknown cost is never zero", "forecast is not earnings"],
  "evidence": ["ledger_reconciliation", "provider_readback", "cost_record"],
  "keywords": ["revenue", "margin", "profitability", "expenses", "budget",
               "reconcile", "pricing review", "financial"]},
 "engineering": {
  "scope": "Implementation, maintenance and reliability",
  "accountable": "NEXUS", "oversight": "MUSE",
  "skills": ["repository_layer_delivery", "webapp_verification",
             "multi-agent-orchestration", "triapp_agent_orchestra"],
  "kpis": ["ci_pass_rate", "mission_recovery_rate", "uptime_pct", "defect_escape_rate"],
  "gates": ["merge only CI green", "no production deploy without owner GO",
            "inspect scripts/deps before executing checkouts"],
  "evidence": ["commit_sha", "test_output", "deployment_readback"],
  "keywords": ["implement", "fix bug", "reliability", "deploy staging", "refactor",
               "ci failure", "engineering", "maintenance"]},
 "knowledge": {
  "scope": "Requirements, skills and verified intelligence",
  "accountable": "BUSINESS_BRAIN", "oversight": "HERMES",
  "skills": ["skill_forge_evaluator", "memory-design", "agent-memory-patterns",
             "self-improving", "reflection-and-self-critique-loops"],
  "kpis": ["requirements_traced_pct", "skills_tested_pct", "stale_evidence_count",
           "forgotten_requirements_found"],
  "gates": ["promotion requires evidence (REG-013)", "no permanent deletion without approval",
            "personal knowledge never enters business brain"],
  "evidence": ["source_provenance", "registry_record", "invocation_test"],
  "keywords": ["requirement", "historical audit", "skill audit", "knowledge",
               "business brain", "forgotten", "registry"]},
 "innovation": {
  "scope": "Research, experiments and new ventures",
  "accountable": "MUSE", "oversight": "SENTINEL",
  "skills": ["offers", "offer_positioning_copy", "product-marketing", "ab-testing",
             "cro_experimentation", "launch"],
  "kpis": ["experiments_run", "experiment_win_rate", "time_to_first_revenue_days",
           "kill_criteria_fired"],
  "gates": ["hypothesis+kill/scale criteria before build", "paused businesses stay paused",
            "no launch without certification+exact approval"],
  "evidence": ["demand_evidence", "experiment_result", "unit_economics"],
  "keywords": ["experiment", "new venture", "opportunity research", "prototype",
               "innovation", "validate offer", "market research"]},
 "quality": {
  "scope": "Independent certification and regression",
  "accountable": "SENTINEL", "oversight": "MUSE",
  "skills": ["llm-as-judge", "red-team", "wow_creative_gate", "gauntlet-loop",
             "agent-evaluation-harness"],
  "kpis": ["qa_pass_rate", "regression_pass_rate", "critical_defects_open",
           "certification_score"],
  "gates": ["producer != scorer", "flagship >=95 / validation >=92, zero critical",
            "REG-001..014 run after material change"],
  "evidence": ["independent_qa_verdict", "regression_output", "artifact_hash"],
  "keywords": ["certify", "qa score", "regression", "red team", "quality",
               "independent verification", "audit output"]},
 "risk": {
  "scope": "Security, permissions and business exposure",
  "accountable": "SENTINEL", "oversight": "MUSE",
  "skills": ["guardrails-and-safety", "prompt-injection-defense",
             "governed_automation_lanes", "crisis-and-moderation"],
  "kpis": ["unauthorized_attempts_blocked", "open_p0_risks", "approval_replays_blocked",
           "cross_business_leaks"],
  "gates": ["owner-only: identity/bank/2FA/spend>cap/production GO",
            "approval exact-hash+expiry+single-use", "business isolation fail-closed"],
  "evidence": ["permission_check", "approval_record", "security_test_output"],
  "keywords": ["security", "permission", "risk review", "exposure", "compliance",
               "approval check", "access control"]},
 "executive": {
  "scope": "Strategy, priorities, resource allocation, bottleneck resolution, owner communication",
  "accountable": "MUSE", "oversight": "SENTINEL",
  "skills": ["agent-task-coordinator", "multi-agent-supervisor", "marketing-plan"],
  "kpis": ["highest_value_mission_identified", "bottlenecks_resolved",
           "owner_decisions_pending", "resource_allocation_accuracy_pct"],
  "gates": ["never bypass quality/financial/risk controls",
            "owner gates unchanged", "decisions from verified state, not reports"],
  "evidence": ["verified_state_readback", "decision_record", "allocation_rationale"],
  "keywords": ["executive priority", "company strategy", "resource allocation",
               "bottleneck resolution", "highest-value action", "strategic objective"]},
 "portfolio": {
  "scope": "Business portfolio: status, offers, readiness, margins, risks, next milestone per business",
  "accountable": "MUSE", "oversight": "FINANCE",
  "skills": ["analytics", "pricing", "offers"],
  "kpis": ["businesses_tracked", "active_businesses", "paused_businesses",
           "portfolio_contribution_margin_pct"],
  "gates": ["paused businesses stay paused without authorization",
            "Atome/LEX/personal isolated, never in portfolio dispatch",
            "retired/paused never counted as active revenue"],
  "evidence": ["portfolio_record", "readiness_readback", "margin_reconciliation"],
  "keywords": ["business portfolio", "portfolio review", "which business",
               "business readiness", "next milestone per business"]},
 "market_intelligence": {
  "scope": "Customer problems, demand, competition, pricing evidence, trends, channels",
  "accountable": "MUSE", "oversight": "SENTINEL",
  "skills": ["customer-research", "client_acquisition_intelligence",
             "marketing-psychology", "analytics"],
  "kpis": ["demand_evidence_items", "pricing_evidence_items",
           "hypotheses_validated", "hypotheses_rejected"],
  "gates": ["verified fact vs hypothesis vs unknown labelled",
            "market size is not obtainable revenue", "no fabricated demand"],
  "evidence": ["source_citation", "demand_evidence", "pricing_evidence"],
  "keywords": ["market demand", "competitor positioning", "customer language",
               "pricing evidence", "trend analysis", "buying behavior"]},
 "product": {
  "scope": "Product strategy, value, differentiation, promise alignment, delivery integrity, versioning",
  "accountable": "NEXUS", "oversight": "SENTINEL",
  "skills": ["offers", "offer_positioning_copy", "product-marketing",
             "copywriting", "pricing"],
  "kpis": ["promise_alignment_pct", "certification_score", "product_defects_open",
           "time_to_first_win_minutes"],
  "gates": ["no traffic to uncertified journey", "producer != scorer",
            "canonical funnel preserved; products rise to promise, never funnel down",
            "MAP is the free AI Automation Map"],
  "evidence": ["artifact_hash", "independent_qa_verdict", "promise_matrix"],
  "keywords": ["product strategy", "promise alignment", "product certification",
               "tier differentiation", "product dossier", "customer value design"]},
 "creative": {
  "scope": "Art direction, brand, visual storytelling, image/video, Golden Assets, creative quality",
  "accountable": "NEXUS", "oversight": "SENTINEL",
  "skills": ["wow_creative_gate", "cinematic-shot-direction", "image",
             "ad-creative", "social_publishing_story_first"],
  "kpis": ["heroes_passing_gate", "creative_qa_score", "golden_assets_protected",
           "redo_cycles"],
  "gates": ["story-first before pixels", "flagship >=95 / validation >=92 zero critical",
            "producer != certifier", "no paid generation without plan+estimate+exact tap",
            "video paused until stills wow unless Dani lifts"],
  "evidence": ["story_card", "independent_qa_verdict", "golden_asset_hash"],
  "keywords": ["art direction", "creative production", "hero image",
               "brand consistency", "visual storytelling", "golden asset"]},
 "marketing": {
  "scope": "Audience, channels, content, funnels, lead magnets, attribution, retention marketing",
  "accountable": "NEXUS", "oversight": "MUSE",
  "skills": ["content-strategy", "highlevel_social_revenue_lane", "lead-magnets",
             "emails", "cro_experimentation", "analytics"],
  "kpis": ["qualified_leads", "landing_conversion_pct", "cost_per_qualified_lead_cents",
           "attribution_coverage_pct"],
  "gates": ["consent-first, suppression fail-closed", "exact-batch publishing only",
            "MAP free AI Automation Map; one post one keyword one CTA",
            "no traffic to uncertified journeys", "USD 5/day cap"],
  "evidence": ["utm_attribution", "consent_record", "campaign_readback"],
  "keywords": ["marketing campaign", "content strategy plan", "lead magnet funnel",
               "channel strategy", "audience intelligence", "attribution review"]},
}

ALL_RESPONSIBILITIES = {"sales","customer","financial","engineering","knowledge",
    "innovation","quality","risk","executive","portfolio","market_intelligence",
    "product","creative","marketing"}

# Complete management contract defaults; per-responsibility fields override.
_CONTRACT_DEFAULTS = {
 "inputs": ["verified company state", "business identity", "objective"],
 "outputs": ["persistent mission", "evidence record", "next action"],
 "actions": ["route", "dispatch mission", "record KPI", "record learning"],
 "dependencies": ["MissionEngine", "existing capability registry"],
 "escalation": ["ambiguity", "gated action without approval", "cross-business request"],
 "failure_handling": ["fail closed", "dead-letter after bounded retries", "escalate to MUSE"],
 "learning": ["record evidence-backed outcome", "promotion requires independent verification"],
 "operational_status": "configured",  # configured != operationally verified
}

def contract(rid):
    """Complete validated management contract for one responsibility."""
    if rid not in RESPONSIBILITIES:
        raise GateError(f"unknown responsibility {rid}")
    r = RESPONSIBILITIES[rid]
    c = dict(_CONTRACT_DEFAULTS)
    c.update({"id": rid, "purpose": r["scope"], "scope": r["scope"],
              "accountable": r["accountable"], "oversight": r["oversight"],
              "skills": r["skills"], "kpis": r["kpis"],
              "evidence_requirements": r["evidence"],
              "authorization_gates": r["gates"]})
    return c

def validate_contracts(skills_dir):
    problems = []
    if set(RESPONSIBILITIES) != ALL_RESPONSIBILITIES:
        problems.append(f"responsibility set drift: {sorted(set(RESPONSIBILITIES) ^ ALL_RESPONSIBILITIES)}")
    required = ("id","purpose","scope","accountable","oversight","skills","inputs",
                "outputs","actions","dependencies","kpis","evidence_requirements",
                "authorization_gates","escalation","failure_handling","learning",
                "operational_status")
    for rid in RESPONSIBILITIES:
        c = contract(rid)
        for f in required:
            if not c.get(f):
                problems.append(f"{rid}: empty contract field {f}")
        if c["accountable"] not in EXISTING_CAPABILITIES or c["oversight"] not in EXISTING_CAPABILITIES:
            problems.append(f"{rid}: unknown capability in contract")
        if c["accountable"] == c["oversight"]:
            problems.append(f"{rid}: accountable == oversight (no independent control)")
        for s in c["skills"]:
            if not os.path.isdir(os.path.join(skills_dir, s)):
                problems.append(f"{rid}: skill {s} not on disk")
    return {"ok": not problems, "problems": problems,
            "responsibilities": len(RESPONSIBILITIES), "new_agents_created": 0}

def validate_registry(skills_dir):
    """Every responsibility must map to existing capability + skills on disk.
    Fails closed if a 'new agent' or missing skill is introduced."""
    problems = []
    if set(RESPONSIBILITIES) != ALL_RESPONSIBILITIES:
        problems.append("responsibility set drift")
    for rid, r in RESPONSIBILITIES.items():
        if r["accountable"] not in EXISTING_CAPABILITIES:
            problems.append(f"{rid}: accountable {r['accountable']} is not an existing capability")
        if r["oversight"] not in EXISTING_CAPABILITIES:
            problems.append(f"{rid}: oversight {r['oversight']} is not an existing capability")
        for s in r["skills"]:
            if not os.path.isdir(os.path.join(skills_dir, s)):
                problems.append(f"{rid}: skill {s} not on disk")
        for field in ("scope","kpis","gates","evidence","keywords"):
            if not r[field]:
                problems.append(f"{rid}: empty {field}")
    return {"ok": not problems, "problems": problems,
            "responsibilities": len(RESPONSIBILITIES), "new_agents_created": 0}

def route(task):
    """Scored keyword routing; unknown/ambiguous escalates, never guesses."""
    t = task.lower(); scores = {}
    for rid, r in RESPONSIBILITIES.items():
        hits = [k for k in r["keywords"] if k in t]
        if hits: scores[rid] = len(hits)
    if not scores:
        return {"ok": False, "responsibility": None,
                "reason": "no management route — escalate to MUSE, do not guess"}
    top = max(scores.values()); winners = [r for r, v in scores.items() if v == top]
    if len(winners) > 1:
        return {"ok": False, "responsibility": None,
                "reason": f"ambiguous route {sorted(winners)} — escalate to MUSE",
                "scores": scores}
    rid = winners[0]
    return {"ok": True, "responsibility": rid, "scores": scores,
            "accountable": RESPONSIBILITIES[rid]["accountable"],
            "oversight": RESPONSIBILITIES[rid]["oversight"],
            "skills": RESPONSIBILITIES[rid]["skills"],
            "specialist": route_specialist_scored(task)}

def dispatch(task, business, engine: MissionEngine, idempotency_key,
             approved=False, budget_cents=0):
    """Route + create persistent mission in existing engine. Gated actions and
    walled-off businesses fail closed. Duplicate dispatch is idempotent."""
    if business in WALLED_OFF:
        raise GateError(f"business '{business}' is walled off from business dispatch")
    if business not in BUSINESSES:
        raise GateError(f"unknown business '{business}' — isolation fail-closed")
    gated = [g for g in GATED_ACTIONS if g in task.lower()]
    if gated and not approved:
        raise GateError(f"gated action {gated} requires exact owner approval")
    r = route(task)
    if not r["ok"]:
        raise GateError(r["reason"])
    mission = engine.create(f"[{r['responsibility']}] {task}", business,
                            idempotency_key, budget_cents=budget_cents)
    return {"mission_id": mission["id"], "responsibility": r["responsibility"],
            "accountable": r["accountable"], "oversight": r["oversight"],
            "skills": r["skills"], "business": business,
            "status": mission["status"], "gated_actions": gated}

class KpiLedger:
    """KPI records require evidence; synthetic/test never counts as real."""
    def __init__(self):
        self.records = []
    def record(self, responsibility, kpi, value, evidence, kind="real"):
        if responsibility not in RESPONSIBILITIES:
            raise GateError(f"unknown responsibility {responsibility}")
        if kpi not in RESPONSIBILITIES[responsibility]["kpis"]:
            raise GateError(f"kpi {kpi} not defined for {responsibility}")
        if not evidence:
            raise GateError("KPI record requires evidence")
        rec = {"responsibility": responsibility, "kpi": kpi, "value": value,
               "evidence": evidence, "kind": kind, "ts": int(time.time())}
        self.records.append(rec); return rec
    def real_total(self, responsibility, kpi):
        return sum(r["value"] for r in self.records
                   if r["responsibility"] == responsibility and r["kpi"] == kpi
                   and r["kind"] == "real")

def dashboard(engine: MissionEngine):
    """Computed from persisted missions, never hand-entered (REG-002)."""
    out = {rid: {"queued": 0, "running": 0, "done": 0, "dead": 0, "total": 0}
           for rid in RESPONSIBILITIES}
    for m in engine.state["missions"].values():
        title = m.get("title", "")
        for rid in RESPONSIBILITIES:
            if title.startswith(f"[{rid}]"):
                out[rid]["total"] += 1
                if m["status"] in out[rid]:
                    out[rid][m["status"]] += 1
    return out

# ---- 14-responsibility cross-department layer (existing MissionEngine only) ----
import hashlib as _hashlib, json as _json

BUSINESS_PORTFOLIO = {
 # status: active|experimental|paused|blocked|retired ; revenue unknown != 0 claim:
 # verified_revenue_cents is None until reconciled evidence exists.
 "trinity_to_start": {"status": "active", "objective": "first verified sale",
   "offers": ["MAP free AI Automation Map", "TO START 13", "POWER PACK 19", "ACTION LAB 29"],
   "readiness": "uncertified", "verified_revenue_cents": None,
   "next_milestone": "product certification + GHL attachment readback"},
 "trinity_studio": {"status": "active", "objective": "premium services cash",
   "offers": ["WOW Reel 497", "Campaign Pack 1490"], "readiness": "partial",
   "verified_revenue_cents": None, "next_milestone": "fix /book + proof"},
 "trinity_action_lab": {"status": "active", "objective": "ladder upsell",
   "offers": ["ACTION LAB 29"], "readiness": "uncertified",
   "verified_revenue_cents": None, "next_milestone": "tier differentiation"},
 "alpha_vision": {"status": "active", "objective": "CRM/social lane",
   "offers": [], "readiness": "partial", "verified_revenue_cents": None,
   "next_milestone": "Automation synthetic proof"},
 "petwise": {"status": "paused", "objective": "TITAN pause until first sale",
   "offers": ["19/9/47 planned"], "readiness": "paused",
   "verified_revenue_cents": None, "next_milestone": "unpause only on authorization"},
 "telegram_course": {"status": "paused", "objective": "TITAN pause until first sale",
   "offers": ["27/17/37 planned"], "readiness": "paused",
   "verified_revenue_cents": None, "next_milestone": "unpause only on authorization"},
 "the_unqualified": {"status": "experimental", "objective": "comedy IP proof",
   "offers": [], "readiness": "unproven", "verified_revenue_cents": None,
   "next_milestone": "voice lock + proof >=95 before publish"},
}
# personal / lex / atome deliberately absent: walled off, never portfolio dispatch.

def portfolio_view():
    return {b: dict(v) for b, v in BUSINESS_PORTFOLIO.items()}

def route_multi(task, business=None):
    """Contextual multi-department routing. Deterministic for gated/walled
    requests: authorization always overrides semantic routing."""
    if business in WALLED_OFF:
        return {"ok": False, "responsibilities": [],
                "reason": f"business '{business}' walled off — routing refused"}
    gated = [g for g in GATED_ACTIONS if g in task.lower()]
    t = task.lower(); scores = {}
    for rid, r in RESPONSIBILITIES.items():
        hits = [k for k in r["keywords"] if k in t]
        if hits: scores[rid] = len(hits)
    if not scores:
        return {"ok": False, "responsibilities": [], "gated_actions": gated,
                "reason": "no management route — escalate to MUSE, do not guess"}
    ranked = sorted(scores, key=lambda r: (-scores[r], r))
    return {"ok": True, "responsibilities": ranked, "scores": scores,
            "gated_actions": gated, "requires_approval": bool(gated),
            "accountable": {r: RESPONSIBILITIES[r]["accountable"] for r in ranked}}

def allocate(candidates, budget_cents=0):
    """Intelligent resource allocation: expected value per cost, risk-adjusted.
    Budget fail-closed; unknown cost rejected, never treated as zero."""
    scored = []
    for c in candidates:
        for f in ("name", "expected_value_cents", "cost_cents", "confidence", "risk"):
            if f not in c or c[f] is None:
                raise GateError(f"candidate missing {f} — unknown is not zero")
        if not (0 <= c["confidence"] <= 1 and 0 <= c["risk"] <= 1):
            raise GateError("confidence/risk must be 0..1")
        ev = c["expected_value_cents"] * c["confidence"] * (1 - c["risk"])
        scored.append({**c, "risk_adjusted_ev_cents": round(ev, 2),
                       "ev_per_cost": round(ev / max(1, c["cost_cents"]), 4)})
    scored.sort(key=lambda c: -c["ev_per_cost"])
    chosen, spent = [], 0
    for c in scored:
        if spent + c["cost_cents"] <= budget_cents:
            chosen.append(c["name"]); spent += c["cost_cents"]
    return {"ranked": scored, "chosen_within_budget": chosen,
            "budget_cents": budget_cents, "allocated_cents": spent}

class PersistentKpiLedger:
    """KPI records persisted in the existing MissionEngine state (FINANCE/
    Business Brain reference layer). Undefined metrics rejected; incompatible
    units never aggregated; missing data is None, never zero; synthetic/
    test/forecast excluded from actuals."""
    KINDS = {"actual", "test", "simulated", "forecast"}
    def __init__(self, engine):
        self.engine = engine
        engine.state.setdefault("kpi_records", [])
    def record(self, responsibility, business, kpi, value, unit, period,
               source, evidence, kind="actual", verification="unverified"):
        if responsibility not in RESPONSIBILITIES:
            raise GateError(f"unknown responsibility {responsibility}")
        if kpi not in RESPONSIBILITIES[responsibility]["kpis"]:
            raise GateError(f"undefined metric {kpi} for {responsibility}")
        if business in WALLED_OFF or business not in BUSINESSES:
            raise GateError(f"business '{business}' isolation fail-closed")
        if kind not in self.KINDS:
            raise GateError(f"bad KPI kind {kind}")
        if value is None or not unit or not period or not source or not evidence:
            raise GateError("KPI requires value+unit+period+source+evidence")
        rec = {"responsibility": responsibility, "business": business, "kpi": kpi,
               "value": value, "unit": unit, "period": period, "source": source,
               "evidence": evidence, "kind": kind, "verification": verification,
               "environment": "local-reference", "ts": int(time.time())}
        self.engine.state["kpi_records"].append(rec); self.engine._persist()
        return rec
    def actual(self, responsibility, kpi, unit=None):
        recs = [r for r in self.engine.state["kpi_records"]
                if r["responsibility"] == responsibility and r["kpi"] == kpi
                and r["kind"] == "actual"]
        if not recs:
            return None  # missing data is unknown, not zero
        units = {r["unit"] for r in recs}
        if unit is None and len(units) > 1:
            raise GateError(f"incompatible units {sorted(units)} — refusing aggregation")
        return sum(r["value"] for r in recs if unit is None or r["unit"] == unit)

def record_learning(engine, responsibility, lesson, evidence, verified=False):
    """Departmental learning; promotion requires verification and can never
    override security/owner gates."""
    if responsibility not in RESPONSIBILITIES:
        raise GateError(f"unknown responsibility {responsibility}")
    if not evidence:
        raise GateError("learning requires evidence")
    low = lesson.lower()
    if any(x in low for x in ("bypass", "ignore approval", "skip consent",
                              "override gate", "publish without")):
        raise GateError("learned content cannot override security/owner gates")
    rec = {"responsibility": responsibility, "lesson": lesson, "evidence": evidence,
           "verified": bool(verified),
           "status": "promoted" if verified else "candidate",
           "ts": int(time.time())}
    engine.state.setdefault("learning", []).append(rec); engine._persist()
    return rec

def recall_learning(engine, responsibility=None):
    return [r for r in engine.state.get("learning", [])
            if r["status"] == "promoted"
            and (responsibility is None or r["responsibility"] == responsibility)]

# Canonical cross-department offer-development pipeline (dependencies, not a
# new orchestrator: stages are missions in the existing MissionEngine).
OFFER_PIPELINE = [
 ("market_intelligence", []),
 ("innovation", ["market_intelligence"]),
 ("financial", ["innovation"]),
 ("executive", ["financial"]),
 ("portfolio", ["financial"]),
 ("product", ["executive", "portfolio"]),
 ("engineering", ["product"]),
 ("creative", ["product"]),
 ("marketing", ["product"]),
 ("quality", ["engineering", "creative", "marketing"]),
 ("risk", ["quality"]),
 ("sales", ["quality", "risk"]),
 ("customer", ["sales"]),
 ("knowledge", ["customer"]),
]

def create_cross_department_mission(objective, business, engine, idempotency_key,
                                    approved=False, budget_cents=0, pipeline=None):
    """Persistent parent + stage missions with dependency graph. Idempotent:
    same key returns the same orchestration. Gated/paused/walled fail closed."""
    if business in WALLED_OFF or business not in BUSINESSES:
        raise GateError(f"business '{business}' isolation fail-closed")
    if BUSINESS_PORTFOLIO.get(business, {}).get("status") == "paused":
        raise GateError(f"business '{business}' is paused — authorization required")
    gated = [g for g in GATED_ACTIONS if g in objective.lower()]
    if gated and not approved:
        raise GateError(f"gated action {gated} requires exact owner approval")
    orch = engine.state.setdefault("orchestrations", {})
    if idempotency_key in orch:
        return orch[idempotency_key]
    stages = pipeline or OFFER_PIPELINE
    for rid, deps in stages:
        if rid not in RESPONSIBILITIES:
            raise GateError(f"unknown responsibility {rid}")
        for d in deps:
            if d not in dict(stages):
                raise GateError(f"stage {rid} depends on missing {d}")
    parent = engine.create(f"[executive] cross-department: {objective}", business,
                           f"{idempotency_key}:parent", budget_cents=budget_cents)
    stage_missions = {}
    for rid, deps in stages:
        m = engine.create(f"[{rid}] {objective}", business,
                          f"{idempotency_key}:{rid}", budget_cents=0)
        stage_missions[rid] = {"mission_id": m["id"], "depends_on": list(deps),
                               "accountable": RESPONSIBILITIES[rid]["accountable"],
                               "oversight": RESPONSIBILITIES[rid]["oversight"]}
    rec = {"id": _hashlib.sha256(idempotency_key.encode()).hexdigest()[:16],
           "objective": objective, "business": business,
           "parent_mission_id": parent["id"], "stages": stage_missions,
           "status": "running", "evidence": [], "ts": int(time.time())}
    orch[idempotency_key] = rec; engine._persist()
    return rec

def _orch(engine, idempotency_key):
    rec = engine.state.get("orchestrations", {}).get(idempotency_key)
    if not rec:
        raise GateError("unknown orchestration")
    return rec

def ready_stages(engine, idempotency_key):
    rec = _orch(engine, idempotency_key); ready = []
    for rid, s in rec["stages"].items():
        m = engine.state["missions"][s["mission_id"]]
        if m["status"] != "queued":
            continue
        if all(engine.state["missions"][rec["stages"][d]["mission_id"]]["status"] == "done"
               for d in s["depends_on"]):
            ready.append(rid)
    return ready

def run_stage(engine, idempotency_key, responsibility, worker, deliverable,
              evidence):
    """Execute one ready stage: dependency gate, lease claim, evidence,
    complete. Blocked stages fail closed; parallel ready stages allowed."""
    rec = _orch(engine, idempotency_key)
    if responsibility not in rec["stages"]:
        raise GateError(f"no stage {responsibility}")
    if responsibility not in ready_stages(engine, idempotency_key):
        raise GateError(f"stage {responsibility} blocked by unfinished dependencies")
    if not deliverable or not evidence:
        raise GateError("stage requires deliverable + evidence")
    mid = rec["stages"][responsibility]["mission_id"]
    claimed = engine.claim(mid, worker)
    engine.effect(mid, f"{idempotency_key}:{responsibility}:deliverable",
                  lambda: {"deliverable": deliverable, "evidence": evidence},
                  worker=worker, fence=claimed["fence_token"])
    engine.complete(mid, worker, fence=claimed["fence_token"])
    rec["evidence"].append({"stage": responsibility, "evidence": evidence,
                            "ts": int(time.time())})
    if all(engine.state["missions"][s["mission_id"]]["status"] == "done"
           for s in rec["stages"].values()):
        rec["status"] = "done"
        parent = engine.state["missions"][rec["parent_mission_id"]]
        if parent["status"] == "queued":
            c = engine.claim(parent["id"], worker)
            engine.complete(parent["id"], worker, fence=c["fence_token"])
    engine._persist()
    return {"stage": responsibility, "mission_id": mid, "status": "done",
            "orchestration_status": rec["status"]}

def jarvis_view(engine):
    """Jarvis readback from persisted records only. Unknowns explicit;
    no mock metrics. Native TRIAPP/Jarvis wiring is Stage 4B (not claimed)."""
    dash = dashboard(engine)
    kpis = engine.state.get("kpi_records", [])
    departments = {}
    for rid in sorted(RESPONSIBILITIES):
        departments[rid] = {
            "objective": RESPONSIBILITIES[rid]["scope"],
            "accountable": RESPONSIBILITIES[rid]["accountable"],
            "oversight": RESPONSIBILITIES[rid]["oversight"],
            "missions": dash[rid],
            "kpi_records": sum(1 for r in kpis if r["responsibility"] == rid),
            "actual_kpis": {k: PersistentKpiLedger(engine).actual(rid, k)
                            for k in RESPONSIBILITIES[rid]["kpis"]},
            "operational_status": "configured-local-reference",
        }
    return {"departments": departments, "portfolio": portfolio_view(),
            "orchestrations": {k: {"objective": v["objective"], "status": v["status"],
                                   "business": v["business"]}
                               for k, v in engine.state.get("orchestrations", {}).items()},
            "promoted_learning": len(recall_learning(engine)),
            "verified_revenue_cents": PersistentKpiLedger(engine).actual(
                "financial", "verified_revenue_cents"),
            "source": "persisted local reference records; native TRIAPP wiring pending Stage 4B"}

def jarvis_answer(question, engine):
    """Executive answers derived from persisted data; unknowns stated."""
    q = question.lower(); view = jarvis_view(engine)
    if "preventing revenue" in q or "first sale" in q:
        blockers = [f"{b}: {v['next_milestone']}" for b, v in view["portfolio"].items()
                    if v["status"] == "active" and v["readiness"] != "certified"]
        return {"answer": "Revenue blockers from portfolio records: " + "; ".join(blockers),
                "verified_revenue_cents": view["verified_revenue_cents"],
                "note": "verified revenue unknown (None) until reconciled actual KPI recorded; not zero-claimed from missing data"}
    if "require me" in q or "decisions" in q:
        return {"answer": "Owner-only: identity/bank/2FA, spend > USD 5/day, exact-batch publish, "
                          "production GO, GHL attachment readback sitting, hero/batch taps.",
                "source": "governance gates in management contracts"}
    if "improved" in q or "learned" in q:
        return {"answer": f"Promoted learning records: {view['promoted_learning']}",
                "learning": recall_learning(engine)}
    if "closest" in q and "certification" in q:
        return {"answer": "No product is certified in portfolio records; TO START is the "
                          "certification focus, readiness=uncertified.",
                "portfolio": view["portfolio"]}
    if "resources" in q:
        return {"answer": "Allocate by risk-adjusted expected value (allocate()); "
                          "active uncertified first-sale path outranks paused businesses.",
                "portfolio": view["portfolio"]}
    return {"answer": "Unknown from persisted records — escalate, do not fabricate.",
            "departments": sorted(view["departments"])}
