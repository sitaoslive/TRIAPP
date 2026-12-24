import os, tempfile, unittest
from enterprise_core import GateError, MissionEngine
from management_responsibilities import (RESPONSIBILITIES, validate_registry, route,
    dispatch, KpiLedger, dashboard)

SKILLS = os.path.expanduser("~/workspace/custom-skills")

class TestManagementResponsibilities(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.engine = MissionEngine(os.path.join(self.tmp, "missions.json"))

    def test_registry_valid_existing_capabilities_and_skills(self):
        v = validate_registry(SKILLS)
        self.assertTrue(v["ok"], v["problems"])
        self.assertEqual(v["responsibilities"], 14)  # extended 8 -> 14, zero new agents
        self.assertEqual(v["new_agents_created"], 0)

    def test_each_responsibility_routes(self):
        cases = {
         "sales": "qualify leads and improve conversion follow-up",
         "customer": "support ticket retention and churn onboarding",
         "financial": "reconcile revenue margin and expenses budget",
         "engineering": "fix bug ci failure reliability maintenance",
         "knowledge": "historical audit forgotten requirement registry",
         "innovation": "experiment new venture opportunity research",
         "quality": "certify qa score regression red team",
         "risk": "security permission risk review compliance",
        }
        for rid, task in cases.items():
            r = route(task)
            self.assertTrue(r["ok"], (rid, r))
            self.assertEqual(r["responsibility"], rid)

    def test_unknown_and_ambiguous_escalate(self):
        self.assertFalse(route("make lunch reservations")["ok"])
        amb = route("security quality")  # 1 hit each: risk vs quality
        self.assertFalse(amb["ok"])

    def test_dispatch_creates_persistent_idempotent_mission(self):
        d1 = dispatch("qualify leads conversion", "trinity_to_start", self.engine, "k1")
        d2 = dispatch("qualify leads conversion", "trinity_to_start", self.engine, "k1")
        self.assertEqual(d1["mission_id"], d2["mission_id"])  # REG-007
        self.assertEqual(d1["accountable"], "NEXUS")
        reopened = MissionEngine(self.engine.path)  # persistence across restart
        self.assertIn(d1["mission_id"], reopened.state["missions"])

    def test_gated_action_fails_closed_without_approval(self):
        with self.assertRaises(GateError):
            dispatch("sales publish outbound send dm", "trinity_studio", self.engine, "k2")
        d = dispatch("sales publish outbound send dm", "trinity_studio", self.engine, "k3",
                     approved=True)
        self.assertTrue(d["gated_actions"])

    def test_walled_off_and_unknown_business_blocked(self):
        for biz in ("personal", "lex", "atome", "unknown_biz"):
            with self.assertRaises(GateError):
                dispatch("qualify conversion", biz, self.engine, f"k-{biz}")

    def test_kpi_requires_evidence_and_synthetic_excluded(self):
        led = KpiLedger()
        with self.assertRaises(GateError):
            led.record("financial", "verified_revenue_cents", 100, evidence="")
        led.record("financial", "verified_revenue_cents", 6100, "test_order", kind="test")
        self.assertEqual(led.real_total("financial", "verified_revenue_cents"), 0)
        led.record("financial", "verified_revenue_cents", 1300, "stripe_readback")
        self.assertEqual(led.real_total("financial", "verified_revenue_cents"), 1300)
        with self.assertRaises(GateError):
            led.record("financial", "made_up_kpi", 1, "x")

    def test_dashboard_computed_from_missions(self):
        dispatch("certify qa score regression", "trinity_to_start", self.engine, "d1")
        dispatch("qualify conversion pipeline", "trinity_to_start", self.engine, "d2")
        dash = dashboard(self.engine)
        self.assertEqual(dash["quality"]["total"], 1)
        self.assertEqual(dash["sales"]["queued"], 1)
        self.assertEqual(sum(v["total"] for v in dash.values()), 2)

    def test_quality_and_risk_owned_by_sentinel(self):
        self.assertEqual(RESPONSIBILITIES["quality"]["accountable"], "SENTINEL")
        self.assertEqual(RESPONSIBILITIES["risk"]["accountable"], "SENTINEL")
        self.assertEqual(RESPONSIBILITIES["financial"]["accountable"], "FINANCE")

if __name__ == "__main__":
    unittest.main()
