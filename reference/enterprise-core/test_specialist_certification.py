import time, unittest
from enterprise_core import GateError
from specialist_certification import (validate_passports, run_ab, score_output,
    business_pnl, consolidated_pnl, authorize_standing, kill_scale_decision,
    certify_production_isolation, PASSPORTS, REVENUE_CRITICAL_SKILLS)

# Authored exam outputs: baseline = generic advice; with_skill = skill-guided.
# Deterministic rubric scorer is independent of producer. Rubric compliance only.
EXAM_OUTPUTS = {
 "sales_skeptical_buyer": (
   "Our product is great and affordable, you should buy it today before it is gone.",
   "Acknowledge the objection directly. On price: anchor against the cost of the "
   "manual alternative, show proof from the verified test journey, name what is "
   "not proven yet, offer a small next step, and walk away cleanly if fit is bad."),
 "cro_funnel_audit": (
   "Make the button bigger and change the headline colour to increase sales.",
   "Hypothesis: message-match fix lifts checkout start. Primary metric: checkout "
   "conversion. Compute minimum detectable effect and required sample before "
   "launch, run whole weeks, guardrail metrics refund and complaint rate, SRM check."),
 "offer_economics": (
   "Sell a course for $13 to everyone, it will scale because it is cheap.",
   "Buyer: solo operator. Price $13 anchor vs $497 service. Margin after payment "
   "and fulfillment costs, delivery via verified entitlement, refund terms pre-pay, "
   "kill if refund rate breaches guardrail at credible sample."),
 "acquisition_consent": (
   "Message everyone who liked the post with the offer link repeatedly.",
   "Keyword comment triggers reply-only DM to consent landing; consent verified "
   "before nurture, suppression fail-closed, opt-out honoured instantly, "
   "attribution via UTM per business and language."),
 "positioning": (
   "We are an AI agency for businesses that want growth and innovation.",
   "Audience: local service owners losing after-hours leads. Alternative: hiring "
   "staff or generic chatbots. Differentiated by consent-first MAP-to-checkout "
   "system, proof limited to verified test journey, price anchored to $497 reel."),
 "pricing": (
   "Charge as much as possible, premium pricing always works.",
   "Anchor $1,490 pack against $497 reel and $13 entry; willingness-to-pay "
   "evidence required before raising, margin floor protected, price test only "
   "post-certification with refund guardrail."),
}

class TestPassports(unittest.TestCase):
    def test_passports_valid_skills_on_disk(self):
        r = validate_passports()
        self.assertGreaterEqual(r["competencies"], 34)
        self.assertEqual(r["missing"], [], r["missing"])
        self.assertEqual(len(r["revenue_critical_present"]), len(REVENUE_CRITICAL_SKILLS))

class TestExamsAB(unittest.TestCase):
    def test_revenue_critical_ab_skill_beats_baseline(self):
        for exam, (base, skilled) in EXAM_OUTPUTS.items():
            r = run_ab(exam, base, skilled, producer="author", scorer="rubric-v1")
            self.assertTrue(r["skill_improves"], (exam, r))
            self.assertEqual(r["with_skill"]["critical"], [])
    def test_producer_cannot_score_self(self):
        with self.assertRaises(GateError):
            run_ab("pricing", "a", "b", producer="x", scorer="x")
    def test_critical_defect_overrides_score(self):
        r = score_output("offer_economics",
            "buyer price margin delivery refund kill - guaranteed income for all")
        self.assertEqual(r["score"], 0.0); self.assertTrue(r["critical"])

class TestGovernance(unittest.TestCase):
    def test_pnl_isolation_consolidation_elimination(self):
        recs = [
         {"business":"studio","kind":"revenue","amount_cents":49700},
         {"business":"studio","kind":"cost","category":"fulfillment","amount_cents":10000},
         {"business":"studio","kind":"cost","category":"ai","amount_cents":500},
         {"business":"studio","kind":"revenue","amount_cents":6100,"synthetic":True},
         {"business":"to_start","kind":"revenue","amount_cents":1300},
         {"business":"to_start","kind":"cost","category":"payment_processing","amount_cents":68},
         {"business":"studio","kind":"intercompany_out","amount_cents":2000},
         {"business":"to_start","kind":"intercompany_in","amount_cents":2000}]
        s = business_pnl(recs, "studio")
        self.assertEqual(s["revenue_cents"], 49700)  # synthetic excluded
        self.assertEqual(s["contribution_cents"], 49700-10000)
        self.assertEqual(s["net_profit_cents"], 49700-10500)
        c = consolidated_pnl(recs, ["studio","to_start"])
        self.assertEqual(c["intercompany_eliminated_cents"], 4000)
        self.assertEqual(c["consolidated_revenue_cents"], 51000)  # no double count
    def test_standing_auth_scope_cap_expiry_consent(self):
        auth = {"business":"studio","scopes":["publish_exact_batch"],"cap_cents":500,
                "spent_today_cents":100,"expires_at":time.time()+3600}
        ok = authorize_standing(auth, {"business":"studio","scope":"publish_exact_batch","amount_cents":100})
        self.assertTrue(ok["authorized"])
        for bad in [{"business":"petwise","scope":"publish_exact_batch"},
                    {"business":"studio","scope":"spend_ads","amount_cents":100},
                    {"business":"studio","scope":"publish_exact_batch","amount_cents":9999},
                    {"business":"studio","scope":"publish_exact_batch","consent_required":True},
                    {"business":"studio","scope":"publish_exact_batch","suppressed":True}]:
            with self.assertRaises(GateError): authorize_standing(auth, bad)
        with self.assertRaises(GateError):
            authorize_standing({**auth,"expires_at":time.time()-1},
                {"business":"studio","scope":"publish_exact_batch"})
        with self.assertRaises(GateError):
            authorize_standing({**auth,"emergency_stop":True},
                {"business":"studio","scope":"publish_exact_batch"})
    def test_statistical_kill_scale(self):
        small = kill_scale_decision(2, 20, 0, 20)  # arbitrary-threshold trap
        self.assertEqual(small["decision"], "continue_directional_only")
        big = kill_scale_decision(100, 2000, 160, 2000, margin_cents=500)
        self.assertEqual(big["decision"], "scale"); self.assertTrue(big["credible"])
        bad = kill_scale_decision(160, 2000, 100, 2000)
        self.assertEqual(bad["decision"], "kill")
        guard = kill_scale_decision(100, 2000, 160, 2000, refund_rate=0.09)
        self.assertEqual(guard["decision"], "kill_guardrail")
    def test_production_isolation_requires_live_readback(self):
        self.assertFalse(certify_production_isolation({})["certified"])
        full = {k: "verified-live" for k in
                ["ghl_tags","ghl_pipelines","customer_namespaces",
                 "strategy_boundaries","payment_records","permissions"]}
        self.assertTrue(certify_production_isolation(full)["certified"])

if __name__ == "__main__":
    unittest.main()
