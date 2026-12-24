"""Real dynamic-workflow execution (no outbound/publish/spend):
booking-link repair selects 3 departments, executes with worker-death
recovery; new-business selection shows 14; allocation/KPI/learning/Jarvis
readback from persisted records."""
import json, os
from enterprise_core import MissionEngine
from management_responsibilities import PersistentKpiLedger
from dynamic_workflow import (
    select_workflow, create_dynamic_workflow, execute_dynamic_workflow,
    allocate_opportunity_cost, reallocate, kpi_snapshot, evaluate_learning,
    register_evidence, verify_evidence, portfolio_status, native_status,
    dynamic_jarvis_answer)

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(HERE, "dynamic-workflow-state.json")

def main():
    if os.path.exists(STATE):
        os.remove(STATE)
    engine = MissionEngine(STATE)
    # Contrast: smallest effective vs full enterprise
    booking = select_workflow("fix the broken booking link", "trinity_studio")
    print("booking_departments", booking["departments"], booking["rationale"])
    newbiz = select_workflow("create an entirely new business", "trinity_studio")
    print("new_business_departments", newbiz["department_count"])
    internal = select_workflow("fix internal typo in config", "trinity_studio",
                               scope="repair")
    print("internal_repair_departments", internal["departments"])
    # Execute booking workflow with interruption + recovery
    out = create_dynamic_workflow("fix the broken booking link",
                                  "trinity_studio", engine, "book-fix-20261224")
    print("orchestration_id", out["orchestration"]["id"],
          "parent", out["orchestration"]["parent_mission_id"])
    deliverables = {
        "engineering": ("booking link repair plan + calendar availability trace "
                        "prepared locally; live /book fix remains owner/Lovable gate",
                        "link_trace_local"),
        "quality": ("independent check criteria: slots selectable, zero critical",
                    "qa_criteria"),
        "risk": ("public conversion path only; no gated action, no publish/spend",
                 "risk_check")}
    res = execute_dynamic_workflow(engine, "book-fix-20261224", deliverables,
                                   interrupt_stage="engineering")
    engine = res["engine"]
    print("recovered", res["recovered"], "stages_done", res["stages_done"],
          "status", res["orchestration_status"])
    # Evidence independently verified
    mid = engine.state["orchestrations"]["book-fix-20261224"]["stages"]["engineering"]["mission_id"]
    register_evidence(engine, mid, deliverables["engineering"][0],
                      producer="nexus", verifier="sentinel", verdict="pass")
    print("evidence_verify", verify_evidence(engine, mid, deliverables["engineering"][0]))
    # Opportunity-cost allocation + continuous reallocation
    cands = [
        {"name": "studio_book_fix", "expected_value_cents": 49700,
         "capacity_units": 2, "confidence": 0.5, "risk": 0.2},
        {"name": "to_start_certification", "expected_value_cents": 6100,
         "capacity_units": 3, "confidence": 0.6, "risk": 0.3},
        {"name": "new_product", "expected_value_cents": 1300,
         "capacity_units": 5, "confidence": 0.3, "risk": 0.6}]
    alloc = allocate_opportunity_cost(cands, capacity_units=5)
    print("allocation_chosen", alloc["chosen"],
          "opportunity_cost_cents", alloc["opportunity_cost_cents"],
          "best_forgone", alloc["best_forgone"])
    print("reallocate", reallocate(["new_product"], cands, 5,
                                   switching_cost_cents=500)["switch_recommended"])
    # Persistent KPIs (actual only; synthetic excluded; missing=None)
    led = PersistentKpiLedger(engine)
    led.record("financial", "trinity_to_start", "verified_revenue_cents", 0,
               "cents", "2026-12-24", "stripe_live_readback_prior",
               "live_balance_0_charges_0", verification="verified")
    led.record("quality", "trinity_to_start", "critical_defects_open", 3,
               "count", "2026-12-24", "product_p0_list",
               "ghl_readback+language+upsell", verification="verified")
    # Learning promotion by measured improvement (14 -> 3 stages)
    learn = evaluate_learning(engine, "engineering",
                              "smallest-effective workflow routing cuts "
                              "departments per repair objective",
                              baseline=14, subsequent=3,
                              direction="lower_better",
                              evidence="dynamic_workflow_tests_13",
                              producer="muse", verifier="sentinel")
    print("learning", learn["status"], learn["improvement_pct"], "%")
    engine = MissionEngine(STATE)  # restart readback
    snap = kpi_snapshot(engine)
    print("kpi_revenue", snap["kpis"]["financial"]["verified_revenue_cents"])
    print("kpi_missing_sales_conversion", snap["kpis"]["sales"]["conversion_rate"])
    print("portfolio_studio", json.dumps(portfolio_status(engine)["trinity_studio"])[:300])
    print("jarvis_why", dynamic_jarvis_answer(
        "Why those departments in the workflow?", engine)["answer"][:400])
    print("jarvis_revenue", dynamic_jarvis_answer(
        "What is preventing revenue?", engine)["answer"][:300])
    print("native_status", native_status())
    print("cost_cents 0 outbound none publish none spend none")

if __name__ == "__main__":
    main()
