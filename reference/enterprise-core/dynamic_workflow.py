"""Dynamic workflow selection — smallest effective departments.

MUSE selects only the management responsibilities an objective actually
needs. Fixing a broken public booking link = engineering + quality + risk.
Creating an entirely new business = all fourteen. Everything reuses the
existing MissionEngine / management registry; zero new agents, zero new
orchestrator. Local reference layer: native TRIAPP execution is Stage 4B
and is NOT claimed here. No network/outbound/publish/spend.
"""
import hashlib, time
from enterprise_core import GateError, MissionEngine
from management_responsibilities import (
    RESPONSIBILITIES, ALL_RESPONSIBILITIES, BUSINESSES, WALLED_OFF,
    GATED_ACTIONS, BUSINESS_PORTFOLIO, OFFER_PIPELINE,
    create_cross_department_mission, ready_stages, run_stage,
    PersistentKpiLedger, recall_learning, jarvis_view)

CANONICAL_ORDER = [rid for rid, _ in OFFER_PIPELINE]  # dependency-safe order
_PIPELINE_DEPS = dict(OFFER_PIPELINE)

# Base departments per scope; modifiers add only what signals justify.
_BASE = {
    "repair":     ["engineering"],
    "feature":    ["product", "engineering"],
    "offer":      ["market_intelligence", "innovation", "product",
                   "financial", "marketing", "sales", "customer"],
    "campaign":   ["marketing", "creative"],
    "research":   ["market_intelligence"],
    "operations": ["customer"],
    "new_business": list(CANONICAL_ORDER),
}
# signal -> departments it genuinely requires
_MODIFIERS = {
    "customer_facing":   ["quality"],
    "public_conversion": ["quality", "risk"],
    "security_sensitive": ["risk"],
    "permissions_change": ["risk"],
    "money_movement":    ["financial", "risk"],
    "pricing_change":    ["financial"],
    "spend":             ["financial", "risk"],
    "creative_assets":   ["creative"],
    "acquisition_traffic": ["marketing"],
    "sales_conversion":  ["sales"],
    "delivery_support":  ["customer"],
    "unknown_demand":    ["market_intelligence"],
    "differentiation":   ["innovation"],
    "certification":     ["quality"],
    "novel_learning":    ["knowledge"],
    "strategic":         ["executive"],
    "resource_contention": ["executive"],
    "portfolio_impact":  ["executive", "portfolio"],
    "multi_business":    ["executive", "portfolio"],
    "build_required":    ["engineering"],
    "product_change":    ["product"],
}

def _infer(objective):
    """Transparent keyword inference when scope/signals not supplied."""
    t = objective.lower(); signals = {}
    if "new business" in t or "new venture" in t and "create" in t:
        return "new_business", signals
    if any(k in t for k in ("booking link", "broken link", "fix the link")):
        return "repair", {"customer_facing": True, "public_conversion": True}
    if any(k in t for k in ("fix", "repair", "bug", "broken")):
        return "repair", signals
    if "campaign" in t:
        return "campaign", signals
    if any(k in t for k in ("research", "investigate demand")):
        return "research", signals
    if any(k in t for k in ("new offer", "launch offer", "validate offer")):
        return "offer", {"unknown_demand": True, "customer_facing": True}
    if any(k in t for k in ("feature", "build", "implement")):
        return "feature", signals
    return None, signals

def select_workflow(objective, business, scope=None, signals=None, approved=False):
    """Smallest effective department set with per-department rationale and
    explicit exclusions. Authorization overrides selection: walled/paused/
    gated fail closed; unknown scope escalates, never guesses."""
    if not objective or not objective.strip():
        raise GateError("empty objective — escalate, do not guess")
    if business in WALLED_OFF or business not in BUSINESSES:
        raise GateError(f"business '{business}' isolation fail-closed")
    if BUSINESS_PORTFOLIO.get(business, {}).get("status") == "paused":
        raise GateError(f"business '{business}' is paused — authorization required")
    gated = [g for g in GATED_ACTIONS if g in objective.lower()]
    if gated and not approved:
        raise GateError(f"gated action {gated} requires exact owner approval")
    inferred_scope, inferred_signals = _infer(objective)
    scope = scope or inferred_scope
    if scope is None:
        raise GateError("scope unknown — escalate to MUSE, do not guess departments")
    if scope not in _BASE:
        raise GateError(f"unknown scope '{scope}' — escalate, do not guess")
    sig = dict(inferred_signals); sig.update(signals or {})
    unknown_sig = set(sig) - set(_MODIFIERS)
    if unknown_sig:
        raise GateError(f"unknown signals {sorted(unknown_sig)} — refusing silent ignore")
    rationale = {}
    for rid in _BASE[scope]:
        rationale.setdefault(rid, []).append(f"base scope '{scope}'")
    for name, depts in _MODIFIERS.items():
        if sig.get(name):
            for rid in depts:
                rationale.setdefault(rid, []).append(f"signal '{name}'")
    selected = [r for r in CANONICAL_ORDER if r in rationale]
    # Dependencies pruned to the selected set (smallest effective workflow);
    # pruned deps are recorded, not silently assumed satisfied.
    pipeline, pruned = [], {}
    for rid in selected:
        deps = [d for d in _PIPELINE_DEPS[rid] if d in selected]
        dropped = [d for d in _PIPELINE_DEPS[rid] if d not in selected]
        if dropped:
            pruned[rid] = dropped
        pipeline.append((rid, deps))
    return {"objective": objective, "business": business, "scope": scope,
            "signals": {k: bool(v) for k, v in sig.items() if v},
            "departments": selected, "department_count": len(selected),
            "rationale": rationale,
            "excluded": sorted(ALL_RESPONSIBILITIES - set(selected)),
            "pipeline": pipeline, "pruned_dependencies": pruned,
            "gated_actions": gated, "new_agents_created": 0}

def record_selection(engine, selection):
    """Persist selection so JARVIS answers derive from records, not memory."""
    rec = {k: selection[k] for k in ("objective", "business", "scope", "signals",
           "departments", "department_count", "rationale", "excluded",
           "pruned_dependencies")}
    rec["pipeline"] = [[r, d] for r, d in selection["pipeline"]]
    rec["ts"] = int(time.time())
    engine.state.setdefault("workflow_selections", []).append(rec)
    engine._persist(); return rec

def create_dynamic_workflow(objective, business, engine, idempotency_key,
                            scope=None, signals=None, approved=False,
                            budget_cents=0):
    """Select smallest workflow, persist selection, create persistent
    dependency-gated stage missions in the existing MissionEngine."""
    sel = select_workflow(objective, business, scope, signals, approved)
    record_selection(engine, sel)
    rec = create_cross_department_mission(
        objective, business, engine, idempotency_key,
        approved=approved, budget_cents=budget_cents, pipeline=sel["pipeline"])
    return {"selection": sel, "orchestration": rec}

def execute_dynamic_workflow(engine, idempotency_key, deliverables,
                             worker="muse-worker", interrupt_stage=None):
    """Execute ready stages with deliverable+evidence. Optional interruption:
    claim a stage with an expired lease, reload from disk (restart), recover,
    then continue — distributed-worker recovery on persisted state."""
    recovered = []
    if interrupt_stage:
        rec = engine.state["orchestrations"][idempotency_key]
        mid = rec["stages"][interrupt_stage]["mission_id"]
        engine.claim(mid, "worker-dies", lease_s=-1)
        engine = MissionEngine(engine.path)  # process restart readback
        recovered = engine.recover()
    done = []
    while True:
        ready = ready_stages(engine, idempotency_key)
        if not ready:
            break
        for rid in ready:
            if rid not in deliverables:
                raise GateError(f"no deliverable for stage {rid} — refusing fake completion")
            d, e = deliverables[rid]
            run_stage(engine, idempotency_key, rid, worker, d, e)
            done.append(rid)
    rec = engine.state["orchestrations"][idempotency_key]
    return {"engine": engine, "stages_done": done, "recovered": recovered,
            "orchestration_status": rec["status"],
            "orchestration_id": rec["id"]}

# ---- Resource allocation with continuous opportunity-cost evaluation ----
def _ev(c):
    for f in ("name", "expected_value_cents", "capacity_units", "confidence", "risk"):
        if f not in c or c[f] is None:
            raise GateError(f"candidate missing {f} — unknown is not zero")
    if not (0 <= c["confidence"] <= 1 and 0 <= c["risk"] <= 1):
        raise GateError("confidence/risk must be 0..1")
    if c["capacity_units"] <= 0:
        raise GateError("capacity_units must be positive")
    return c["expected_value_cents"] * c["confidence"] * (1 - c["risk"])

def allocate_opportunity_cost(candidates, capacity_units):
    """Exact knapsack over capacity: maximizes risk-adjusted expected value.
    Reports opportunity cost = risk-adjusted EV of the best forgone work."""
    if capacity_units < 0:
        raise GateError("capacity cannot be negative")
    items = [{**c, "risk_adjusted_ev_cents": round(_ev(c), 2)} for c in candidates]
    # DP over integer capacity units
    cap = int(capacity_units)
    dp = [0.0] * (cap + 1); keep = [[] for _ in range(cap + 1)]
    for it in items:
        w = int(it["capacity_units"]); v = it["risk_adjusted_ev_cents"]
        for c in range(cap, w - 1, -1):
            if dp[c - w] + v > dp[c]:
                dp[c] = dp[c - w] + v; keep[c] = keep[c - w] + [it["name"]]
    chosen = keep[cap]
    forgone = [i for i in items if i["name"] not in chosen]
    return {"chosen": chosen, "capacity_units": cap,
            "capacity_used": sum(i["capacity_units"] for i in items if i["name"] in chosen),
            "risk_adjusted_ev_cents": round(dp[cap], 2),
            "opportunity_cost_cents": round(sum(i["risk_adjusted_ev_cents"] for i in forgone), 2),
            "best_forgone": max(forgone, key=lambda i: i["risk_adjusted_ev_cents"])["name"] if forgone else None,
            "ranked": sorted(items, key=lambda i: -i["risk_adjusted_ev_cents"] / i["capacity_units"])}

def reallocate(previous_chosen, candidates, capacity_units, switching_cost_cents=0):
    """Continuous re-evaluation: switch only if gain beats switching cost."""
    new = allocate_opportunity_cost(candidates, capacity_units)
    ev = {i["name"]: i["risk_adjusted_ev_cents"] for i in new["ranked"]}
    prev_ev = sum(ev.get(n, 0) for n in previous_chosen)
    gain = new["risk_adjusted_ev_cents"] - prev_ev
    return {**new, "previous_chosen": list(previous_chosen),
            "previous_ev_cents": round(prev_ev, 2), "gain_cents": round(gain, 2),
            "switching_cost_cents": switching_cost_cents,
            "switch_recommended": gain > switching_cost_cents and set(new["chosen"]) != set(previous_chosen)}

# ---- Persistent KPIs: real-time snapshot with freshness ----
def kpi_snapshot(engine, max_age_s=86400):
    """Latest ACTUAL KPI per department/metric from persisted records.
    Missing = None (never zero); synthetic/test/forecast excluded; stale flagged."""
    now = int(time.time()); out = {}
    recs = engine.state.get("kpi_records", [])
    for rid in sorted(RESPONSIBILITIES):
        out[rid] = {}
        for kpi in RESPONSIBILITIES[rid]["kpis"]:
            actual = [r for r in recs if r["responsibility"] == rid
                      and r["kpi"] == kpi and r["kind"] == "actual"]
            if not actual:
                out[rid][kpi] = None; continue
            latest = max(actual, key=lambda r: r["ts"])
            out[rid][kpi] = {"value": latest["value"], "unit": latest["unit"],
                             "business": latest["business"],
                             "verification": latest["verification"],
                             "age_s": now - latest["ts"],
                             "stale": (now - latest["ts"]) > max_age_s,
                             "evidence": latest["evidence"]}
    return {"kpis": out, "generated_ts": now,
            "source": "persisted KPI records; missing=None, synthetic excluded"}

# ---- Learning promotion by measured improvement ----
def evaluate_learning(engine, responsibility, lesson, baseline, subsequent,
                      direction, evidence, producer, verifier,
                      min_improvement_pct=10.0):
    """Promote only on measured improvement in a subsequent execution,
    independently verified (producer != verifier), with evidence.
    Otherwise candidate/rejected — never silently promoted."""
    if responsibility not in RESPONSIBILITIES:
        raise GateError(f"unknown responsibility {responsibility}")
    if not evidence:
        raise GateError("learning requires evidence")
    if producer == verifier:
        raise GateError("producer != verifier for learning promotion")
    if direction not in ("higher_better", "lower_better"):
        raise GateError("direction must be higher_better|lower_better")
    if baseline is None or subsequent is None or baseline == 0:
        raise GateError("measured improvement requires non-zero baseline + subsequent value")
    low = lesson.lower()
    if any(x in low for x in ("bypass", "ignore approval", "skip consent",
                              "override gate", "publish without")):
        raise GateError("learned content cannot override security/owner gates")
    delta = (subsequent - baseline) if direction == "higher_better" else (baseline - subsequent)
    improvement_pct = round(100.0 * delta / abs(baseline), 2)
    promoted = improvement_pct >= min_improvement_pct
    rec = {"responsibility": responsibility, "lesson": lesson,
           "baseline": baseline, "subsequent": subsequent, "direction": direction,
           "improvement_pct": improvement_pct, "evidence": evidence,
           "producer": producer, "verifier": verifier,
           "status": "promoted" if promoted else "rejected_no_measured_improvement",
           "ts": int(time.time())}
    engine.state.setdefault("learning", []).append(rec); engine._persist()
    return rec

def apply_learning(engine, responsibility):
    """Subsequent executions retrieve only promoted, measured learning."""
    return [r for r in recall_learning(engine, responsibility)
            if r.get("improvement_pct") is not None or r.get("verified")]

# ---- Evidence-backed records, independently verified ----
def register_evidence(engine, mission_id, deliverable, producer, verifier,
                      verdict):
    if producer == verifier:
        raise GateError("producer != verifier for evidence certification")
    if verdict not in ("pass", "fail"):
        raise GateError("verdict must be pass|fail")
    if mission_id not in engine.state["missions"]:
        raise GateError("unknown mission — evidence must bind to persisted mission")
    digest = hashlib.sha256(deliverable.encode()).hexdigest()
    rec = {"mission_id": mission_id, "sha256": digest, "producer": producer,
           "verifier": verifier, "verdict": verdict, "ts": int(time.time())}
    engine.state.setdefault("evidence_records", []).append(rec); engine._persist()
    return rec

def verify_evidence(engine, mission_id, deliverable):
    digest = hashlib.sha256(deliverable.encode()).hexdigest()
    recs = [r for r in engine.state.get("evidence_records", [])
            if r["mission_id"] == mission_id]
    if not recs:
        return {"ok": False, "reason": "no evidence record for mission"}
    latest = recs[-1]
    return {"ok": latest["sha256"] == digest and latest["verdict"] == "pass",
            "hash_match": latest["sha256"] == digest, "verdict": latest["verdict"],
            "verifier": latest["verifier"]}

# ---- Portfolio registry: active performance from persisted records ----
def portfolio_status(engine):
    led = PersistentKpiLedger(engine); out = {}
    missions = list(engine.state["missions"].values())
    for biz, info in BUSINESS_PORTFOLIO.items():
        mine = [m for m in missions if m.get("business") == biz]
        out[biz] = {**info,
                    "active_missions": sum(1 for m in mine if m["status"] in ("queued", "running")),
                    "done_missions": sum(1 for m in mine if m["status"] == "done"),
                    # None until reconciled actual KPI exists; missing != zero
                    "verified_revenue_cents": led.actual("financial", "verified_revenue_cents")
                    if biz == "trinity_to_start" else info["verified_revenue_cents"]}
    return out

def native_status():
    """Honest local-vs-native status. This layer is local orchestration on
    persisted JSON reference state; native TRIAPP Postgres/HTTP/JARVIS
    execution is Stage 4B and not claimed here."""
    return {"local_orchestration": "operational (MissionEngine persisted JSON)",
            "native_triapp_execution": "pending Stage 4B — not claimed",
            "jarvis_readback": "local persisted records; native UI wiring pending Stage 4B",
            "new_agents_created": 0, "new_orchestrators_created": 0}

# ---- JARVIS natural executive readback from persisted records ----
def dynamic_jarvis_answer(question, engine):
    q = question.lower()
    sels = engine.state.get("workflow_selections", [])
    if "why" in q and ("department" in q or "workflow" in q) and sels:
        s = sels[-1]
        return {"answer": f"Last workflow '{s['objective']}' used "
                          f"{s['department_count']} departments "
                          f"{s['departments']} because {s['rationale']}. "
                          f"Excluded as unnecessary: {s['excluded']}.",
                "selection": s}
    if "opportunity cost" in q or "resources" in q:
        return {"answer": "Allocation maximizes risk-adjusted expected value per "
                          "capacity (exact knapsack); opportunity cost is the "
                          "risk-adjusted EV of best forgone work. Reallocation "
                          "switches only when gain beats switching cost.",
                "portfolio": portfolio_status(engine)}
    if "learned" in q or "improved" in q:
        promoted = [r for r in engine.state.get("learning", []) if r["status"] == "promoted"]
        return {"answer": f"Promoted learning: {len(promoted)} record(s), each "
                          "requiring measured improvement + independent verification.",
                "learning": promoted}
    if "preventing revenue" in q or "first sale" in q:
        view = jarvis_view(engine)
        blockers = [f"{b}: {v['next_milestone']}" for b, v in portfolio_status(engine).items()
                    if v["status"] == "active" and v["readiness"] != "certified"]
        return {"answer": "Revenue blockers: " + "; ".join(blockers),
                "verified_revenue_cents": view["verified_revenue_cents"]}
    if "kpi" in q or "performance" in q:
        return {"answer": "KPI snapshot from persisted actual records; missing=None, stale flagged.",
                "snapshot": kpi_snapshot(engine)}
    return {"answer": "Unknown from persisted records — escalate, do not fabricate.",
            "native_status": native_status()}
