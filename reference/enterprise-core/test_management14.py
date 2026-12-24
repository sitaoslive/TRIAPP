import os, tempfile, unittest
from enterprise_core import GateError, MissionEngine
from management_responsibilities import (
    RESPONSIBILITIES, ALL_RESPONSIBILITIES, validate_registry, validate_contracts,
    contract, route, route_multi, allocate, PersistentKpiLedger,
    record_learning, recall_learning, create_cross_department_mission,
    ready_stages, run_stage, jarvis_view, jarvis_answer, portfolio_view,
    OFFER_PIPELINE)

SKILLS = os.path.expanduser("~/workspace/custom-skills")

class TestManagement14(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.path = os.path.join(self.tmp, "missions.json")
        self.engine = MissionEngine(self.path)

    def test_fourteen_valid_no_new_agents_contracts_complete(self):
        self.assertEqual(set(RESPONSIBILITIES), ALL_RESPONSIBILITIES)
        self.assertEqual(len(RESPONSIBILITIES), 14)
        v = validate_registry(SKILLS); self.assertTrue(v["ok"], v["problems"])
        c = validate_contracts(SKILLS); self.assertTrue(c["ok"], c["problems"])
        self.assertEqual(c["new_agents_created"], 0)
        for rid in RESPONSIBILITIES:
            self.assertNotEqual(contract(rid)["accountable"], contract(rid)["oversight"])

    def test_new_six_route_single(self):
        cases = {
         "executive": "executive priority company strategy resource allocation",
         "portfolio": "business portfolio portfolio review which business",
         "market_intelligence": "market demand competitor positioning customer language",
         "product": "product strategy promise alignment tier differentiation",
         "creative": "art direction creative production hero image",
         "marketing": "marketing campaign lead magnet funnel channel strategy",
        }
        for rid, task in cases.items():
            r = route(task)
            self.assertTrue(r["ok"], (rid, r)); self.assertEqual(r["responsibility"], rid)

    def test_multi_department_routing_and_adversarial(self):
        r = route_multi("market demand pricing evidence then product strategy "
                        "promise alignment and marketing campaign lead magnet funnel")
        self.assertTrue(r["ok"])
        self.assertTrue({"market_intelligence", "product", "marketing"}
                        <= set(r["responsibilities"]))
        # gated action flagged, semantic routing never grants approval
        g = route_multi("marketing campaign publish outbound", "trinity_studio")
        self.assertTrue(g["requires_approval"])
        # walled-off business refused even with valid keywords
        self.assertFalse(route_multi("product strategy", "lex")["ok"])
        self.assertFalse(route_multi("product strategy", "personal")["ok"])
        self.assertFalse(route_multi("make lunch")["ok"])

    def test_cross_department_dependencies_parallel_and_idempotent(self):
        rec = create_cross_department_mission(
            "validate TO START first-sale offer", "trinity_to_start",
            self.engine, "xd1")
        again = create_cross_department_mission(
            "validate TO START first-sale offer", "trinity_to_start",
            self.engine, "xd1")
        self.assertEqual(rec["id"], again["id"])
        self.assertEqual(len(rec["stages"]), 14)
        self.assertEqual(ready_stages(self.engine, "xd1"), ["market_intelligence"])
        with self.assertRaises(GateError):  # dependency gate
            run_stage(self.engine, "xd1", "product", "w1", "d", "e")
        run_stage(self.engine, "xd1", "market_intelligence", "w1", "demand brief", "src")
        run_stage(self.engine, "xd1", "innovation", "w1", "offer concept", "ev")
        run_stage(self.engine, "xd1", "financial", "w1", "unit economics", "ev")
        # executive + portfolio become ready in parallel
        self.assertEqual(set(ready_stages(self.engine, "xd1")),
                         {"executive", "portfolio"})

    def test_cross_department_full_run_restart_recovery(self):
        create_cross_department_mission("first-sale preparation",
                                        "trinity_to_start", self.engine, "xd2")
        # interrupt: claim first stage, expire lease, recover after reopen
        mid = self.engine.state["orchestrations"]["xd2"]["stages"]["market_intelligence"]["mission_id"]
        self.engine.claim(mid, "dead-worker", lease_s=-1)
        reopened = MissionEngine(self.path)
        self.assertIn(mid, reopened.recover())
        self.engine = reopened
        done = []
        while True:
            ready = ready_stages(self.engine, "xd2")
            if not ready:
                break
            for rid in ready:
                run_stage(self.engine, "xd2", rid, "w1",
                          f"{rid} deliverable", f"{rid} evidence")
                done.append(rid)
        self.assertEqual(len(done), 14)
        rec = self.engine.state["orchestrations"]["xd2"]
        self.assertEqual(rec["status"], "done")
        parent = self.engine.state["missions"][rec["parent_mission_id"]]
        self.assertEqual(parent["status"], "done")
        # persisted across restart
        again = MissionEngine(self.path)
        self.assertEqual(again.state["orchestrations"]["xd2"]["status"], "done")

    def test_paused_and_gated_cross_department_fail_closed(self):
        with self.assertRaises(GateError):
            create_cross_department_mission("revive", "petwise", self.engine, "xd3")
        with self.assertRaises(GateError):
            create_cross_department_mission("publish outbound campaign",
                                            "trinity_studio", self.engine, "xd4")
        with self.assertRaises(GateError):
            create_cross_department_mission("x", "atome", self.engine, "xd5")

    def test_kpi_persistent_synthetic_excluded_missing_not_zero(self):
        led = PersistentKpiLedger(self.engine)
        self.assertIsNone(led.actual("financial", "verified_revenue_cents"))
        led.record("financial", "trinity_to_start", "verified_revenue_cents",
                   6100, "cents", "2026-12", "test_order", "usd61_test", kind="test")
        led.record("financial", "trinity_to_start", "verified_revenue_cents",
                   9999, "cents", "2026-12", "forecast", "model", kind="forecast")
        self.assertIsNone(led.actual("financial", "verified_revenue_cents"))
        led.record("financial", "trinity_to_start", "verified_revenue_cents",
                   0, "cents", "2026-12", "stripe_readback", "live_balance_0",
                   verification="verified")
        self.assertEqual(led.actual("financial", "verified_revenue_cents"), 0)
        with self.assertRaises(GateError):
            led.record("financial", "trinity_to_start", "made_up", 1, "cents",
                       "2026-12", "x", "y")
        with self.assertRaises(GateError):  # incompatible units
            led.record("financial", "trinity_to_start", "verified_revenue_cents",
                       5, "eur_cents", "2026-12", "x", "y")
            led.actual("financial", "verified_revenue_cents")
        reopened = PersistentKpiLedger(MissionEngine(self.path))
        self.assertEqual(reopened.actual("financial", "verified_revenue_cents",
                                         unit="cents"), 0)

    def test_allocation_risk_adjusted_budget_fail_closed(self):
        out = allocate([
            {"name": "studio_book_fix", "expected_value_cents": 49700,
             "cost_cents": 0, "confidence": 0.5, "risk": 0.2},
            {"name": "new_product", "expected_value_cents": 1300,
             "cost_cents": 400, "confidence": 0.3, "risk": 0.6},
        ], budget_cents=500)
        self.assertEqual(out["ranked"][0]["name"], "studio_book_fix")
        self.assertLessEqual(out["allocated_cents"], 500)
        with self.assertRaises(GateError):  # unknown cost is not zero
            allocate([{"name": "x", "expected_value_cents": 1,
                       "cost_cents": None, "confidence": 1, "risk": 0}])

    def test_learning_promotion_and_gate_protection(self):
        record_learning(self.engine, "creative",
                        "templated commands rejected by semantic detector",
                        "stage3_regression", verified=True)
        record_learning(self.engine, "creative", "unverified idea", "note")
        self.assertEqual(len(recall_learning(self.engine, "creative")), 1)
        with self.assertRaises(GateError):
            record_learning(self.engine, "sales",
                            "bypass approval to publish without consent", "x",
                            verified=True)
        reopened = MissionEngine(self.path)
        self.assertEqual(len(recall_learning(reopened)), 1)

    def test_portfolio_isolation_and_statuses(self):
        p = portfolio_view()
        self.assertEqual(p["petwise"]["status"], "paused")
        self.assertEqual(p["trinity_to_start"]["status"], "active")
        for walled in ("personal", "lex", "atome"):
            self.assertNotIn(walled, p)
        self.assertIsNone(p["trinity_to_start"]["verified_revenue_cents"])

    def test_jarvis_readback_and_answers_from_records(self):
        create_cross_department_mission("first-sale preparation",
                                        "trinity_to_start", self.engine, "xd6")
        run_stage(self.engine, "xd6", "market_intelligence", "w1",
                  "demand brief", "sources")
        view = jarvis_view(self.engine)
        self.assertEqual(len(view["departments"]), 14)
        self.assertEqual(view["departments"]["market_intelligence"]["missions"]["done"], 1)
        self.assertIsNone(view["verified_revenue_cents"])  # unknown, not mock
        a = jarvis_answer("What is preventing revenue?", self.engine)
        self.assertIn("GHL attachment", a["answer"])
        b = jarvis_answer("What decisions genuinely require me?", self.engine)
        self.assertIn("Owner-only", b["answer"])
        c = jarvis_answer("unrelated gibberish xyz", self.engine)
        self.assertIn("do not fabricate", c["answer"])

    def test_offer_pipeline_covers_all_fourteen(self):
        self.assertEqual({r for r, _ in OFFER_PIPELINE}, ALL_RESPONSIBILITIES)

if __name__ == "__main__":
    unittest.main()
