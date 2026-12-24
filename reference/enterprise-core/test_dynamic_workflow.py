import os, tempfile, time, unittest
from enterprise_core import GateError, MissionEngine
from management_responsibilities import PersistentKpiLedger
from dynamic_workflow import (
    select_workflow, create_dynamic_workflow, execute_dynamic_workflow,
    allocate_opportunity_cost, reallocate, kpi_snapshot, evaluate_learning,
    apply_learning, register_evidence, verify_evidence, portfolio_status,
    native_status, dynamic_jarvis_answer)

class DynamicWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.path = os.path.join(self.tmp, "state.json")
        self.engine = MissionEngine(self.path)

    def test_booking_link_smallest_three_departments(self):
        s = select_workflow("fix the broken booking link", "trinity_studio")
        self.assertEqual(s["departments"], ["engineering", "quality", "risk"])
        self.assertEqual(s["department_count"], 3)
        self.assertIn("marketing", s["excluded"])
        self.assertEqual(s["pipeline"],
                         [("engineering", []), ("quality", ["engineering"]),
                          ("risk", ["quality"])])

    def test_internal_repair_single_department(self):
        s = select_workflow("fix internal typo in config", "trinity_studio",
                            scope="repair")
        self.assertEqual(s["departments"], ["engineering"])

    def test_new_business_all_fourteen(self):
        s = select_workflow("create an entirely new business", "trinity_studio")
        self.assertEqual(s["department_count"], 14)
        self.assertEqual(s["excluded"], [])

    def test_offer_subset_not_fourteen_and_signals_add_only_needed(self):
        s = select_workflow("validate offer for studio", "trinity_studio")
        self.assertLess(s["department_count"], 14)
        self.assertIn("market_intelligence", s["departments"])
        self.assertNotIn("executive", s["departments"])  # no contention signal
        s2 = select_workflow("validate offer for studio", "trinity_studio",
                             signals={"resource_contention": True,
                                      "creative_assets": True})
        self.assertIn("executive", s2["departments"])
        self.assertIn("creative", s2["departments"])

    def test_gates_fail_closed(self):
        with self.assertRaises(GateError):  # walled off
            select_workflow("fix booking link", "lex")
        with self.assertRaises(GateError):  # paused business
            select_workflow("fix booking link", "petwise")
        with self.assertRaises(GateError):  # gated without approval
            select_workflow("publish the campaign", "trinity_studio", scope="campaign")
        with self.assertRaises(GateError):  # unknown scope escalates
            select_workflow("do something vague", "trinity_studio")
        with self.assertRaises(GateError):  # unknown signal not ignored
            select_workflow("fix bug", "trinity_studio", scope="repair",
                            signals={"telepathy": True})

    def test_allocation_knapsack_and_opportunity_cost(self):
        cands = [
            {"name": "book_fix", "expected_value_cents": 49700, "capacity_units": 2,
             "confidence": 0.5, "risk": 0.2},
            {"name": "certify", "expected_value_cents": 6100, "capacity_units": 3,
             "confidence": 0.6, "risk": 0.3},
            {"name": "new_product", "expected_value_cents": 1300, "capacity_units": 5,
             "confidence": 0.3, "risk": 0.6}]
        a = allocate_opportunity_cost(cands, capacity_units=5)
        self.assertEqual(set(a["chosen"]), {"book_fix", "certify"})
        self.assertEqual(a["best_forgone"], "new_product")
        self.assertGreater(a["opportunity_cost_cents"], 0)
        self.assertLessEqual(a["capacity_used"], 5)
        with self.assertRaises(GateError):  # unknown value is not zero
            allocate_opportunity_cost([{"name": "x", "capacity_units": 1,
                                        "confidence": 1, "risk": 0}], 5)

    def test_reallocate_switches_only_when_gain_beats_switching_cost(self):
        cands = [
            {"name": "a", "expected_value_cents": 10000, "capacity_units": 5,
             "confidence": 1.0, "risk": 0.0},
            {"name": "b", "expected_value_cents": 12000, "capacity_units": 5,
             "confidence": 1.0, "risk": 0.0}]
        self.assertTrue(reallocate(["a"], cands, 5, switching_cost_cents=500)
                        ["switch_recommended"])
        self.assertFalse(reallocate(["a"], cands, 5, switching_cost_cents=5000)
                         ["switch_recommended"])

    def test_kpi_snapshot_persistent_fresh_stale_synthetic_missing(self):
        led = PersistentKpiLedger(self.engine)
        led.record("financial", "trinity_to_start", "verified_revenue_cents", 0,
                   "cents", "2026-12-24", "stripe_readback", "balance_0",
                   verification="verified")
        led.record("financial", "trinity_to_start", "verified_revenue_cents", 999999,
                   "cents", "2026-12-24", "synthetic", "test_only", kind="simulated")
        self.engine = MissionEngine(self.path)  # restart persistence
        snap = kpi_snapshot(self.engine)
        rev = snap["kpis"]["financial"]["verified_revenue_cents"]
        self.assertEqual(rev["value"], 0)          # synthetic excluded
        self.assertFalse(rev["stale"])
        self.assertIsNone(snap["kpis"]["sales"]["conversion_rate"])  # missing != 0
        stale = kpi_snapshot(self.engine, max_age_s=-1)
        self.assertTrue(stale["kpis"]["financial"]["verified_revenue_cents"]["stale"])

    def test_learning_promotion_requires_measured_improvement(self):
        good = evaluate_learning(self.engine, "engineering",
                                 "smallest-workflow routing cuts stage count",
                                 baseline=14, subsequent=3, direction="lower_better",
                                 evidence="dynamic_workflow_tests",
                                 producer="muse", verifier="sentinel")
        self.assertEqual(good["status"], "promoted")
        self.assertGreater(good["improvement_pct"], 10)
        bad = evaluate_learning(self.engine, "engineering", "unproven tweak",
                                baseline=100, subsequent=99,
                                direction="higher_better", evidence="guess",
                                producer="muse", verifier="sentinel")
        self.assertEqual(bad["status"], "rejected_no_measured_improvement")
        with self.assertRaises(GateError):  # producer == verifier
            evaluate_learning(self.engine, "engineering", "self-certified",
                              1, 2, "higher_better", "e", "muse", "muse")
        applied = apply_learning(self.engine, "engineering")
        self.assertEqual(len(applied), 1)

    def test_evidence_hash_independent_verification_and_tamper(self):
        m = self.engine.create("[engineering] fix booking link",
                               "trinity_studio", "ev-1")
        register_evidence(self.engine, m["id"], "booking link fixed + trace",
                          producer="nexus", verifier="sentinel", verdict="pass")
        self.assertTrue(verify_evidence(self.engine, m["id"],
                                        "booking link fixed + trace")["ok"])
        self.assertFalse(verify_evidence(self.engine, m["id"],
                                         "tampered deliverable")["ok"])
        with self.assertRaises(GateError):
            register_evidence(self.engine, m["id"], "x", "nexus", "nexus", "pass")

    def test_dynamic_workflow_execution_with_recovery_and_idempotency(self):
        out = create_dynamic_workflow("fix the broken booking link",
                                      "trinity_studio", self.engine, "book-1")
        self.assertEqual(out["selection"]["department_count"], 3)
        again = create_dynamic_workflow("fix the broken booking link",
                                        "trinity_studio", self.engine, "book-1")
        self.assertEqual(again["orchestration"]["id"], out["orchestration"]["id"])
        deliverables = {
            "engineering": ("booking link repaired; calendar slots reachable",
                            "link_trace"),
            "quality": ("independent check: slots selectable, zero critical",
                        "qa_verdict"),
            "risk": ("no gated action taken; public path only", "risk_check")}
        res = execute_dynamic_workflow(self.engine, "book-1", deliverables,
                                       interrupt_stage="engineering")
        self.assertEqual(res["stages_done"], ["engineering", "quality", "risk"])
        self.assertEqual(len(res["recovered"]), 1)  # worker-death recovery
        self.assertEqual(res["orchestration_status"], "done")
        # persisted after restart
        engine2 = MissionEngine(self.path)
        self.assertEqual(engine2.state["orchestrations"]["book-1"]["status"], "done")

    def test_jarvis_readback_from_persisted_selection(self):
        create_dynamic_workflow("fix the broken booking link", "trinity_studio",
                                self.engine, "book-2")
        ans = dynamic_jarvis_answer("Why those departments in the workflow?",
                                    self.engine)
        self.assertIn("3 departments", ans["answer"])
        self.assertIn("engineering", ans["answer"])
        rev = dynamic_jarvis_answer("What is preventing revenue?", self.engine)
        self.assertIn("blockers", rev["answer"].lower())

    def test_portfolio_and_native_status_honest(self):
        create_dynamic_workflow("fix the broken booking link", "trinity_studio",
                                self.engine, "book-3")
        pf = portfolio_status(self.engine)
        self.assertEqual(pf["petwise"]["status"], "paused")
        self.assertIsNone(pf["trinity_studio"]["verified_revenue_cents"])
        self.assertGreater(pf["trinity_studio"]["active_missions"], 0)
        ns = native_status()
        self.assertIn("not claimed", ns["native_triapp_execution"])
        self.assertEqual(ns["new_agents_created"], 0)

if __name__ == "__main__":
    unittest.main()
