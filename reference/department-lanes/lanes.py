"""Logical shared-service department lanes for Trinity businesses.

Design rule (2026-12-23 separation system, applied commercially 2026-12-24):
shared *infrastructure*, isolated *brand, audience, financial, customer and
strategy* per business. These are logical lanes over existing capabilities
(GHL Alpha Vision, Stripe, Social Planner, Automation, Gmail, Drive/Sheets,
Canva, GitHub, Cloudflare, existing skills) -- not decorative agents.
Enterprise-core expansion is frozen: a lane may only apply an existing
capability commercially; proposing new core surface is rejected.
"""
from __future__ import annotations

from dataclasses import dataclass, field

ENTERPRISE_CORE_FROZEN = True


class IsolationError(Exception):
    """Raised when a request would cross a per-business wall."""


class FrozenCoreError(Exception):
    """Raised when a request tries to expand enterprise-core while frozen."""


# ---------------------------------------------------------------- businesses
@dataclass(frozen=True)
class Business:
    biz: str                 # biz: tag value, e.g. "studio"
    brand: str
    keyword: str | None      # keyword law: one keyword = one business
    audience: str
    financial_tag: str       # P&L line; never blended
    customer_namespace: str  # CRM tag/pipeline namespace
    strategy_pack: str       # knowledge pack; loaded only for this biz
    status: str              # active | paused | excluded


BUSINESSES: dict[str, Business] = {b.biz: b for b in [
    Business("studio", "Trinityaibrand (studio)", "ICON",
             "SMB owners, LinkedIn high-ticket", "pnl:studio",
             "biz:studio", "selling-studio-high-ticket", "active"),
    Business("tostart", "TRINITY TO START / MAP", "MAP",
             "solopreneurs, low-ticket volume", "pnl:tostart",
             "biz:tostart", "selling-tostart-low-ticket", "active"),
    Business("actionlab", "TRINITY ACTION LAB", None,
             "TO START buyers only", "pnl:actionlab",
             "biz:actionlab", "selling-actionlab-ascension", "active"),
    Business("affiliate-highlevel", "Affiliate: HighLevel", None,
             "operators evaluating HighLevel", "pnl:affiliate-highlevel",
             "biz:affiliate-highlevel", "selling-affiliates/highlevel", "active"),
    Business("affiliate-beehiiv", "Affiliate: beehiiv", None,
             "newsletter creators", "pnl:affiliate-beehiiv",
             "biz:affiliate-beehiiv", "selling-affiliates/beehiiv", "active"),
    Business("unqualified", "THE UNQUALIFIED", None,  # keyword unapproved
             "podcast/shorts audience", "pnl:unqualified",
             "biz:unqualified", "selling-unqualified-media", "paused"),
    Business("petwise", "PETWISE", "ROUTINE",
             "pet owners (own account only)", "pnl:petwise",
             "biz:petwise", "selling-petwise", "paused"),
    Business("telegram", "Telegram course", None,
             "Telegram community builders", "pnl:telegram",
             "biz:telegram", "selling-telegram-course", "paused"),
    # Independent / personal walls: never served by Trinity lanes.
    Business("excluded-a", "Excluded business A (independent)", None, "independent audience",
             "pnl:excluded-a", "none", "none", "excluded"),
    Business("excluded-b", "Excluded business B (independent, no access)", None, "n/a",
             "pnl:excluded-b", "none", "none", "excluded"),
    Business("personal", "Personal world", None, "owner/family",
             "pnl:personal", "none", "none", "excluded"),
]}


def client_business(slug: str) -> Business:
    """Each client is its own business; template never pre-filled."""
    return Business(f"client-{slug}", f"Client {slug}", None,
                    f"{slug} consented audience", f"pnl:client-{slug}",
                    f"biz:client-{slug}", f"client-selling-template/{slug}",
                    "active")


# ---------------------------------------------------------------- departments
@dataclass(frozen=True)
class Kpi:
    name: str
    formula: str
    threshold: str       # kill/scale or target; baseline revenue is USD 0
    cadence: str


@dataclass(frozen=True)
class Lane:
    dept: str
    purpose: str
    existing_capabilities: tuple[str, ...]  # must already exist; no new core
    inputs: tuple[str, ...]
    outputs: tuple[str, ...]
    owner_function: str   # a function + gate, not a decorative persona
    sla: str
    kpis: tuple[Kpi, ...]


LANES: dict[str, Lane] = {lane.dept: lane for lane in [
    Lane("growth_intelligence",
         "Find demand and borrowed audiences per business; market intel only "
         "for unconsented prospects.",
         ("client_acquisition_intelligence skill", "Apify scored intelligence "
          "(do-not-contact)", "GHL Social Planner 5 accounts",
          "competitor_profiling skill", "2h client/order watch"),
         ("biz-tagged market signals", "channel metrics per biz"),
         ("ranked opportunity brief per biz", "exact-batch traffic proposals"),
         "Trinity primary; publish only owner exact batch", "weekly brief",
         (Kpi("qualified_reach_per_biz", "reach with biz UTM / week",
              "grow; no blended reach", "weekly"),
          Kpi("map_submit_rate", "MAP submits / MAP visits",
              ">=15% scale, <15% fix/kill", "daily"),
          Kpi("intel_to_batch_rate", "approved exact batches / briefs",
              "track; 0 outbound without tap", "weekly"))),
    Lane("conversion_optimization",
         "Turn consented attention into buyers; kill/scale on evidence.",
         ("GHL funnel+store Stripe Live $13/$19/$29", "MAP keyword->DM "
          "Automation", "cro_experimentation skill", "offers/copywriting skills"),
         ("per-biz funnel events", "DM/email replies (consented)"),
         ("experiment backlog per biz", "kill/scale decision"),
         "Trinity primary; price/batch changes owner tap", "daily metrics",
         (Kpi("landing_to_checkout", "checkouts / landing visits",
              "0 checkouts per >=100 visits = kill/fix", "daily"),
          Kpi("bump_upsell_take", "bump+upsell orders / orders",
              "track AOV per biz", "weekly"),
          Kpi("refund_rate", "refunds / orders", ">5% pause lane", "weekly"))),
    Lane("partnerships",
         "Partner workshops, affiliates, marketplaces -- per-vendor sub-lanes.",
         ("HighLevel affiliate 40%", "beehiiv Partner 50%/12mo",
          "partner workshop pack", "marketplace research (Gumroad/Fiverr/Contra)"),
         ("consented/introduced partner list", "vendor terms verified date"),
         ("co-hosted MAP workshop", "FTC-disclosed tutorial/review"),
         "Trinity primary; outreach/KYC/payout owner gate",
         "per campaign",
         (Kpi("partner_qualified_leads", "consented leads / partner event",
              "kill <2 qualified per 20 outreach", "per event"),
          Kpi("affiliate_epc_per_vendor", "commission / clicks per vendor",
              "park vendor 90d/0 paid/>=500 clicks", "monthly"),
          Kpi("disclosure_compliance", "assets with FTC disclosure / assets",
              "100%", "per asset"))),
    Lane("customer_experience",
         "Onboarding, activation, support, refunds -- buyer lane only.",
         ("GHL tiered course grant/revoke Automation", "membership courses",
          "support@trinityai.studio", "30-day guarantee"),
         ("order event with biz tag", "support ticket with biz tag"),
         ("access granted to correct tier only", "resolved ticket / refund"),
         "Trinity primary; refunds per runbook, owner notified on buy",
         "first response <4 business hours",
         (Kpi("activation_rate", "buyers completing first win / buyers",
              "track per biz; fix stuck points", "weekly"),
          Kpi("support_sla", "tickets answered in SLA / tickets",
              ">=95%", "weekly"),
          Kpi("grant_accuracy", "correct-tier grants / orders",
              "100%; wrong tier = P0", "per order"))),
    Lane("retention",
         "Expansion, renewal, referral -- only inside the buyer's business.",
         ("ACTION LAB ascension ladder", "Content Engine $1,190/mo offer",
          "consented email (Gmail/GHL)", "churn_prevention skill"),
         ("buyer health/activation per biz", "consent record"),
         ("expansion offer to same-biz buyers", "referral ask after win"),
         "Trinity primary; cross-biz bridge only named owner tap",
         "Day1/3/7/14 cadence",
         (Kpi("expansion_rate", "buyers taking next tier / buyers",
              "track per biz", "monthly"),
          Kpi("referral_rate", "permissioned referrals / happy buyers",
              "real proof only, 0 fake", "monthly"),
          Kpi("churn_save_rate", "saves / cancel intents", "track", "monthly"))),
    Lane("finance",
         "Per-business P&L, reconciliation, caps; never blended.",
         ("Stripe ALPHA VISION METHOD LLC", "GHL orders/payments",
          "USD 5/day spend cap ledger", "2h order watch"),
         ("settled transactions with biz tag", "fees/refunds per biz"),
         ("verified profit per biz", "reconciliation exception list"),
         "Trinity primary; bank/tax/>$5-day owner gate", "weekly close",
         (Kpi("verified_profit_per_biz",
              "settled revenue - refunds - fees - delivery, per biz",
              "baseline USD 0 until settled sale", "weekly"),
          Kpi("reconciliation_breaks", "unmatched orders", "0", "weekly"),
          Kpi("spend_cap_compliance", "days over USD 5 cap", "0", "daily"))),
    Lane("engineering",
         "Keep existing funnel/store/automation/TRIAPP reliable; apply, "
         "do not expand enterprise-core.",
         ("GHL Automation workflows", "GitHub sitaoslive/TRIAPP CI-green "
          "merge pattern", "Cloudflare", "Render staging"),
         ("defect with biz tag + evidence", "failing test"),
         ("fix with regression test", "readback verification"),
         "Trinity primary; production GO owner gate", "P0 same day",
         (Kpi("checkout_uptime", "successful synthetic checks / checks",
              "100% live routes, no TEST MODE", "daily"),
          Kpi("defect_escape_rate", "buyer-hit defects / releases",
              "0 P0 escapes", "per release"),
          Kpi("ci_green_merges", "merges with green CI / merges",
              "100%", "per merge"))),
    Lane("learning_innovation",
         "Turn failures/experiments into tested playbook updates per biz.",
         ("147 custom skills (gated)", "win/loss log design",
          "weekly skill review", "TITAN scoring, independent QA"),
         ("experiment result per biz", "objection/win-loss record"),
         ("versioned skill/playbook update", "regression test or rubric"),
         "Trinity primary; producer != scorer", "weekly review",
         (Kpi("experiments_closed", "experiments with decision / opened",
              "no winner on tiny n", "weekly"),
          Kpi("playbook_updates_tested", "updates with test/rubric / updates",
              "100%", "weekly"),
          Kpi("score_inflation", "self-scores overturned by QA",
              "track; flagship >=95 only independent", "per asset"))),
]}


# ---------------------------------------------------------------- requests
@dataclass
class LaneRequest:
    dept: str
    biz: str
    capability: str                 # must be an existing lane capability
    keyword: str | None = None      # brand wall
    audience_consent: str | None = None  # form|keyword|purchase|booking|partner
    customer_ref: str | None = None      # must live in biz namespace
    strategy_pack: str | None = None     # must be this biz's pack
    financial_tag: str | None = None     # must be this biz's P&L line
    cross_biz: str | None = None         # destination biz, if bridging
    cross_promo_approval: str | None = None  # named owner tap text
    expands_enterprise_core: bool = False


def authorize(req: LaneRequest) -> str:
    """Return 'approved' or raise IsolationError/FrozenCoreError.

    Commercial application of existing capability inside one business is
    the default path. Anything crossing brand/audience/financial/customer/
    strategy walls, touching excluded worlds, or expanding the frozen
    enterprise-core is denied.
    """
    if req.expands_enterprise_core and ENTERPRISE_CORE_FROZEN:
        raise FrozenCoreError(
            "enterprise-core expansion frozen: apply existing capability "
            "commercially or prepare owner decision")
    lane = LANES.get(req.dept)
    if lane is None:
        raise IsolationError(f"unknown department lane: {req.dept}")
    if req.capability not in lane.existing_capabilities:
        raise IsolationError(
            f"capability not existing in {req.dept}: {req.capability!r} "
            "(no decorative lanes, no invented capability)")
    biz = BUSINESSES.get(req.biz) or (
        client_business(req.biz[7:]) if req.biz.startswith("client-") else None)
    if biz is None:
        raise IsolationError(f"unknown business (quarantine, do not guess): {req.biz}")
    if biz.status == "excluded":
        raise IsolationError(f"{req.biz} is independent/personal: no Trinity lane")
    if biz.status == "paused" and req.dept not in ("learning_innovation",
                                                    "engineering", "finance"):
        raise IsolationError(f"{req.biz} paused: selling lanes dormant")
    # Brand wall: keyword law.
    if req.keyword is not None and req.keyword != biz.keyword:
        raise IsolationError(
            f"keyword {req.keyword} does not belong to {req.biz} "
            f"(belongs to {[b.biz for b in BUSINESSES.values() if b.keyword == req.keyword]})")
    # Audience wall: outbound-facing lanes need a consent source.
    if req.dept in ("growth_intelligence", "conversion_optimization",
                    "partnerships", "retention") and req.audience_consent is None:
        raise IsolationError("audience consent source required (consent-first)")
    if req.audience_consent not in (None, "form", "keyword", "purchase",
                                     "booking", "partner"):
        raise IsolationError(f"invalid consent source: {req.audience_consent}")
    # Customer wall: reference must be namespaced to this business.
    if req.customer_ref is not None and not req.customer_ref.startswith(
            biz.customer_namespace + ":"):
        raise IsolationError(
            f"customer {req.customer_ref} outside {biz.customer_namespace}")
    # Strategy wall: only this business's knowledge pack may be loaded.
    if req.strategy_pack is not None and req.strategy_pack != biz.strategy_pack:
        raise IsolationError(
            f"strategy pack {req.strategy_pack} is not {req.biz}'s pack")
    # Financial wall: only this business's P&L line.
    if req.financial_tag is not None and req.financial_tag != biz.financial_tag:
        raise IsolationError(
            f"financial tag {req.financial_tag} != {biz.financial_tag} "
            "(never blended)")
    # Cross-business bridge: only with a named approval naming both sides.
    if req.cross_biz is not None:
        approval = req.cross_promo_approval or ""
        if req.biz not in approval or req.cross_biz not in approval:
            raise IsolationError(
                "cross-business bridge needs named owner tap naming "
                "source, destination, audience, asset, data")
    return "approved"


# ---------------------------------------------------------------- KPI events
@dataclass
class KpiLedger:
    """Per-business KPI events. Blended aggregation is refused by design."""
    events: list[tuple[str, str, float]] = field(default_factory=list)

    def record(self, biz: str, kpi: str, value: float) -> None:
        if biz not in BUSINESSES and not biz.startswith("client-"):
            raise IsolationError(f"unknown business: {biz}")
        if BUSINESSES.get(biz, client_business("x")).status == "excluded":
            raise IsolationError(f"{biz} excluded from Trinity KPIs")
        self.events.append((biz, kpi, value))

    def total(self, biz: str, kpi: str) -> float:
        return sum(v for b, k, v in self.events if b == biz and k == kpi)

    def blended_total(self, kpi: str) -> float:
        raise IsolationError(
            "blended KPI/P&L across businesses refused: report per biz")


def validate_registry() -> list[str]:
    """No decorative lanes: every lane needs existing capability, inputs,
    outputs, owner function, SLA and KPIs; every KPI needs a threshold."""
    problems = []
    for lane in LANES.values():
        if not lane.existing_capabilities:
            problems.append(f"{lane.dept}: no existing capability")
        if not (lane.inputs and lane.outputs and lane.owner_function
                and lane.sla):
            problems.append(f"{lane.dept}: missing io/owner/sla")
        if not lane.kpis or any(not k.threshold for k in lane.kpis):
            problems.append(f"{lane.dept}: KPI without threshold")
    keywords = [b.keyword for b in BUSINESSES.values() if b.keyword]
    if len(keywords) != len(set(keywords)):
        problems.append("keyword law violated: duplicate keyword owner")
    return problems
