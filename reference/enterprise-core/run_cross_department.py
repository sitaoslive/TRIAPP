"""Real cross-department mission: first-sale preparation (no outbound,
no publish, no spend). Executes all 14 stages through existing MissionEngine
with dependency gates, interruption+recovery, KPI + learning persistence,
Jarvis readback. Deliverables are concise evidence-backed work products."""
import json, os
from enterprise_core import MissionEngine
from management_responsibilities import (
    create_cross_department_mission, ready_stages, run_stage,
    PersistentKpiLedger, record_learning, jarvis_view, jarvis_answer, allocate)

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(HERE, "management14-state.json")
KEY = "first-sale-prep-20261224"

DELIVERABLES = {
 "market_intelligence": ("Demand: EN US/CA + ES MX/CO small operators; MAP free "
   "AI Automation Map is canonical lead magnet; demand evidence = prior Apify "
   "17,575 scored prospects (intelligence only, do-not-contact), no fabricated demand.",
   "apify_sprint_record+map_canonical"),
 "innovation": ("Differentiated concept: done-for-you AI workspace + 108 "
   "differentiated commands, not generic prompt pack.", "product_flagship_record"),
 "financial": ("Economics: 13/19/29 ladder, USD 61 basket; 1 studio 497 sale = "
   "38x a 13 sale; verified revenue USD 0; cap USD 5/day prepaid.", "stripe_readback_0"),
 "executive": ("Priority: certify TO START + fix studio /book before new products; "
   "effort 50 studio / 30 ladder / 20 creator prep.", "allocation_record"),
 "portfolio": ("Portfolio: TO START/studio active uncertified; PETWISE/Telegram "
   "paused TITAN; UNQUALIFIED experimental; Atome/LEX/personal walled off.",
   "portfolio_view"),
 "product": ("Product: preserve premium funnel; resolve GHL attachment readback, "
   "10-language promise, Power/Action tier value; no traffic until certified.",
   "promise_matrix_p0_list"),
 "engineering": ("Engineering: registry/mission/bridge reference proven locally; "
   "native TRIAPP wiring is Stage 4B, not duplicated here.", "enterprise_core_tests"),
 "creative": ("Creative: heroes 0/7 flagship >=95; story-first, producer != scorer; "
   "video paused until stills wow.", "hero_qa_record"),
 "marketing": ("Marketing: MAP keyword lane, exact-batch only, consent-first; "
   "LinkedIn premium acquisition; no traffic to uncertified journey.", "map_lane_record"),
 "quality": ("Quality: independent QA gate >=92 validation / >=95 flagship, "
   "zero critical; product certification NO until P0s close.", "independent_qa_gate"),
 "risk": ("Risk: owner gates identity/bank/2FA/spend/publish/production GO; "
   "approval exact-hash expiry single-use; isolation fail-closed.", "risk_contract"),
 "sales": ("Sales prep only: qualification/conversion/follow-up ready; zero "
   "outbound without consent + exact batch.", "consent_first_lane"),
 "customer": ("Customer prep: delivery exactly-once after verified payment + "
   "attachment; refund revokes; support/refund drill required.", "lifecycle_tests"),
 "knowledge": ("Knowledge: 14 responsibilities, contracts, KPI/learning persisted; "
   "forgotten-requirement registry continues Stage 2/3.", "management14_registry"),
}

def main():
    if os.path.exists(STATE):
        os.remove(STATE)
    engine = MissionEngine(STATE)
    rec = create_cross_department_mission(
        "first-sale preparation: certify TO START ladder + studio proof",
        "trinity_to_start", engine, KEY)
    print("orchestration_id", rec["id"], "parent_mission", rec["parent_mission_id"])
    # interruption + recovery proof on first stage
    mid = rec["stages"]["market_intelligence"]["mission_id"]
    engine.claim(mid, "worker-dies", lease_s=-1)
    engine = MissionEngine(STATE)  # restart
    print("recovered_after_restart", engine.recover())
    alloc = allocate([
        {"name": "studio_book_fix", "expected_value_cents": 49700,
         "cost_cents": 0, "confidence": 0.5, "risk": 0.2},
        {"name": "to_start_certification", "expected_value_cents": 6100,
         "cost_cents": 0, "confidence": 0.6, "risk": 0.3},
        {"name": "new_product", "expected_value_cents": 1300,
         "cost_cents": 400, "confidence": 0.3, "risk": 0.6}], budget_cents=500)
    print("allocation_ranked", [r["name"] for r in alloc["ranked"]],
          "chosen", alloc["chosen_within_budget"])
    done = []
    while True:
        ready = ready_stages(engine, KEY)
        if not ready:
            break
        for rid in ready:
            d, e = DELIVERABLES[rid]
            out = run_stage(engine, KEY, rid, "muse-worker", d, e)
            done.append(rid)
            print("stage_done", rid, out["mission_id"])
    led = PersistentKpiLedger(engine)
    led.record("financial", "trinity_to_start", "verified_revenue_cents", 0,
               "cents", "2026-12-24", "stripe_live_readback_prior",
               "live_balance_0_charges_0", verification="verified")
    led.record("quality", "trinity_to_start", "critical_defects_open", 3,
               "count", "2026-12-24", "product_p0_list",
               "ghl_readback+language+upsell", verification="verified")
    record_learning(engine, "knowledge",
                    "management responsibilities are logical lanes on existing "
                    "capabilities; cross-department stages reuse MissionEngine, "
                    "no new agents or orchestrator",
                    "management14_tests", verified=True)
    engine = MissionEngine(STATE)  # restart readback
    view = jarvis_view(engine)
    print("stages_completed", len(done), done)
    print("orchestration_status",
          engine.state["orchestrations"][KEY]["status"])
    print("jarvis_departments", len(view["departments"]),
          "verified_revenue_cents", view["verified_revenue_cents"],
          "promoted_learning", view["promoted_learning"])
    print("jarvis_answer_revenue",
          json.dumps(jarvis_answer("What is preventing revenue?", engine))[:400])
    print("cost_cents 0 outbound none publish none spend none")

if __name__ == "__main__":
    main()
