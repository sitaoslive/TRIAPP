import unittest

from lanes import (BUSINESSES, LANES, FrozenCoreError, IsolationError,
                   KpiLedger, LaneRequest, authorize, validate_registry)

CAP = {d: lane.existing_capabilities[0] for d, lane in LANES.items()}


def req(dept="conversion_optimization", biz="tostart", **kw):
    kw.setdefault("audience_consent", "keyword")
    return LaneRequest(dept=dept, biz=biz, capability=CAP[dept], **kw)


class RegistryTests(unittest.TestCase):
    def test_eight_departments_present(self):
        self.assertEqual(set(LANES), {
            "growth_intelligence", "conversion_optimization", "partnerships",
            "customer_experience", "retention", "finance", "engineering",
            "learning_innovation"})

    def test_no_decorative_lanes(self):
        self.assertEqual(validate_registry(), [])
        for lane in LANES.values():
            self.assertGreaterEqual(len(lane.kpis), 3, lane.dept)


class IsolationTests(unittest.TestCase):
    def test_happy_path_each_active_business(self):
        self.assertEqual(authorize(req(keyword="MAP")), "approved")
        self.assertEqual(authorize(req(
            dept="growth_intelligence", biz="studio", keyword="ICON",
            audience_consent="partner")), "approved")
        self.assertEqual(authorize(req(
            dept="customer_experience", biz="actionlab",
            audience_consent=None,
            customer_ref="biz:actionlab:buyer-1")), "approved")
        self.assertEqual(authorize(req(
            dept="finance", biz="client-acme", audience_consent=None,
            financial_tag="pnl:client-acme")), "approved")

    def test_brand_wall_keyword_law(self):
        with self.assertRaises(IsolationError):  # MAP is not studio's
            authorize(req(biz="studio", keyword="MAP"))
        with self.assertRaises(IsolationError):  # ICON is not tostart's
            authorize(req(keyword="ICON"))

    def test_audience_wall_consent_required(self):
        with self.assertRaises(IsolationError):
            authorize(req(audience_consent=None))
        with self.assertRaises(IsolationError):  # scraped != consent
            authorize(req(audience_consent="apify-scrape"))

    def test_customer_wall_namespace(self):
        with self.assertRaises(IsolationError):
            authorize(req(dept="customer_experience", audience_consent=None,
                          customer_ref="biz:studio:buyer-9"))

    def test_strategy_wall_pack_isolation(self):
        with self.assertRaises(IsolationError):
            authorize(req(strategy_pack="selling-studio-high-ticket"))
        self.assertEqual(authorize(req(
            strategy_pack="selling-tostart-low-ticket")), "approved")

    def test_financial_wall_no_blending(self):
        with self.assertRaises(IsolationError):
            authorize(req(dept="finance", audience_consent=None,
                          financial_tag="pnl:studio"))
        ledger = KpiLedger()
        ledger.record("tostart", "verified_profit_per_biz", 0)
        ledger.record("studio", "verified_profit_per_biz", 0)
        self.assertEqual(ledger.total("tostart", "verified_profit_per_biz"), 0)
        with self.assertRaises(IsolationError):
            ledger.blended_total("verified_profit_per_biz")

    def test_excluded_worlds_never_served(self):
        for biz in ("excluded-a", "excluded-b", "personal"):
            with self.assertRaises(IsolationError, msg=biz):
                authorize(req(biz=biz))

    def test_paused_business_selling_dormant(self):
        with self.assertRaises(IsolationError):
            authorize(req(biz="petwise", keyword="ROUTINE"))
        # Non-selling maintenance lanes still allowed while paused.
        self.assertEqual(authorize(req(
            dept="finance", biz="petwise", audience_consent=None,
            financial_tag="pnl:petwise")), "approved")

    def test_unknown_business_quarantined(self):
        with self.assertRaises(IsolationError):
            authorize(req(biz="mystery"))

    def test_cross_biz_bridge_needs_named_tap(self):
        with self.assertRaises(IsolationError):
            authorize(req(cross_biz="studio"))
        self.assertEqual(authorize(req(
            cross_biz="studio",
            cross_promo_approval="Cross-promo: tostart -> studio, "
            "audience MAP buyers, asset kickoff invite, data none")),
            "approved")

    def test_invented_capability_rejected(self):
        bad = LaneRequest(dept="finance", biz="tostart",
                          capability="quantum revenue agent")
        with self.assertRaises(IsolationError):
            authorize(bad)

    def test_enterprise_core_frozen(self):
        with self.assertRaises(FrozenCoreError):
            authorize(req(expands_enterprise_core=True))


if __name__ == "__main__":
    unittest.main(verbosity=2)
