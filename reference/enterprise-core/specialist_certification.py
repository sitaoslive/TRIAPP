"""Specialist intelligence certification layer (2026-12-24).

Reuses existing enterprise-core MissionEngine; no new agents/orchestrator.
Provides: competency passports, deterministic exam/A-B harness (producer!=scorer,
critical-fail override), financial P&L isolation+consolidation, scoped standing
authorization, statistical kill/scale, production-isolation readback gate.
Scores from this harness prove harness behaviour + rubric compliance of the
submitted outputs only; they do NOT prove commercial competence (revenue USD 0).
"""
import math, os, re, time
from enterprise_core import GateError

SKILLS_DIR = os.path.expanduser("~/workspace/custom-skills")

# competency -> (owner, [skill dirs], benchmark, weakness, mission, milestone)
PASSPORTS = {
 "executive_intelligence": ("MUSE", ["governed_automation_lanes"], "two consecutive missions", "unattended unproven", "24h window", "persistent autonomy proof"),
 "business_strategy": ("MUSE", ["marketing-plan", "offers"], "opportunity ranking", "demand unvalidated", "validate studio/TO START", "first sale"),
 "market_research": ("NEXUS", ["customer-research", "competitor-profiling"], "opportunity memo", "no demand proof", "consented validation", "qualified leads"),
 "competitive_intelligence": ("NEXUS", ["competitors", "competitor-profiling"], "competitor teardown", "no live pricing readback", "fresh teardown", "priced vs market"),
 "consumer_psychology": ("MUSE", ["marketing-psychology"], "objection exam", "theory only", "exam + objections log", "applied in copy A/B"),
 "behavioral_economics": ("MUSE", ["marketing-psychology", "pricing"], "price-frame exam", "anchoring untested live", "controlled price test", "post-cert test"),
 "customer_acquisition": ("NEXUS", ["client_acquisition_intelligence", "consent_first_selling_automation"], "ICP+channel+consent sequence", "0 consented flow live", "MAP synthetic", "live consented lead"),
 "lead_generation": ("NEXUS", ["lead-magnets", "facebook-groups"], "MAP journey", "keyword DM unproven", "Automation synthetic", "DM readback"),
 "lead_qualification": ("NEXUS", ["sales_qualification_intelligence"], "qualification scenarios", "no real leads", "exam scenarios", "live pipeline"),
 "sales": ("NEXUS", ["sales-enablement", "offer_positioning_copy"], "skeptical-buyer exam", "54/100 dept, 0 closes", "skeptical-buyer exam", "first close"),
 "negotiation": ("MUSE", ["sales_qualification_intelligence"], "negotiation exam", "no dedicated evidence", "add exam, no new agent", "exam pass"),
 "objection_handling": ("NEXUS", ["offer_positioning_copy", "cold-email"], "adversarial exam", "drafts only", "adversarial exam", "exam pass"),
 "marketing_strategy": ("MUSE", ["marketing-plan", "marketing-ideas"], "channel experiment design", "plans > outcomes", "one channel experiment", "measured result"),
 "demand_generation": ("NEXUS", ["content-strategy", "launch"], "demand readback", "no demand readback", "UTM ledger", "attributed demand"),
 "branding": ("MUSE", ["persona", "wow_creative_gate"], "premium system vs Golden Assets", "heroes <92", "hero lane >=92", "flagship pass"),
 "positioning": ("MUSE", ["offer_positioning_copy", "product-marketing"], "positioning A/B", "output unbenchmarked", "A/B exam", "blind delta"),
 "advertising": ("NEXUS", ["ads", "ad-creative"], "2 campaign concepts", "no paid proof", "organic proof first", "controlled test"),
 "media_buying": ("NEXUS", ["ads", "analytics", "attribution"], "micro-test design", "never exercised", "gated micro-test post-cert", "measured CAC"),
 "creative_direction": ("MUSE", ["cinematic-shot-direction", "wow_creative_gate"], "hero still >=92/95", "0/7 flagship", "hero redo lane", "independent >=92"),
 "copywriting": ("NEXUS", ["copywriting", "copy-editing"], "copy A/B", "conversion unknown", "A/B exam", "blind delta"),
 "storytelling": ("MUSE", ["social_publishing_story_first", "longform-script"], "hook/story exam", "output <gate", "stills wow first", "gate pass"),
 "content_production": ("NEXUS", ["ig-reel", "tiktok-script"], "platform-native script", "engagement ~0", "save/send metrics", "30d metrics"),
 "cinematography": ("MUSE", ["cinematic-shot-direction", "lighting-direction"], "shot plan exam", "video paused", "stills gate", "lifted test"),
 "video_editing": ("NEXUS", ["music-video-production"], "edit plan exam", "no proven pipeline", "one lifted test", "proof edit"),
 "social_algorithms": ("NEXUS", ["ig-viral"], "algorithm memo", "no outcome data", "30d metrics", "measured reach"),
 "community_growth": ("NEXUS", ["community-building", "facebook-groups"], "rules ledger", "plan only", "listen phase", "value posts"),
 "conversion_optimization": ("NEXUS", ["cro_experimentation", "ab-testing", "paywalls"], "funnel audit + experiment design", "routing fixed 2026-12-24; no traffic", "live test post-traffic", "measured lift"),
 "product_innovation": ("MUSE", ["offers", "free-tools", "launch"], "offer + unit economics", "QA73 fail", "certify TO START", "cert pass"),
 "offer_engineering": ("MUSE", ["offers", "pricing", "verified_revenue_loop"], "ladder economics", "WTP unvalidated", "first sale", "paid validation"),
 "pricing": ("FINANCE", ["pricing"], "pricing exam", "0 transactions", "price test", "paid data"),
 "partnerships": ("MUSE", ["co-marketing", "influencer-marketing", "referrals"], "creator wave design", "0 signed", "wave-1 exact batch", "signed partner"),
 "customer_experience": ("NEXUS", ["onboarding", "churn-prevention"], "journey synthetic", "no customers", "synthetic->live", "first delivery"),
 "retention": ("NEXUS", ["emails", "churn-prevention", "referrals"], "retention plan", "no cohort", "post-first-sale", "cohort data"),
 "finance": ("FINANCE", ["verified_revenue_loop"], "reconciliation exam", "margin unproven", "real reconciliation", "first P&L"),
 "engineering": ("NEXUS", ["webapp_verification"], "defect repair + regression", "enterprise route anomaly", "smoke fix", "authenticated traces"),
 "organizational_learning": ("HERMES", ["memory-design", "skill_forge_evaluator"], "before/after exam", "storage != improvement", "measured delta", "promoted learning"),
}

REVENUE_CRITICAL_SKILLS = ["offers", "offer_positioning_copy", "product-marketing",
 "copywriting", "pricing", "consent_first_selling_automation",
 "client_acquisition_intelligence", "highlevel_social_revenue_lane",
 "cro_experimentation", "wow_creative_gate"]

def validate_passports(skills_dir=SKILLS_DIR):
    missing = []
    for comp, (owner, skills, *_rest) in PASSPORTS.items():
        if not owner: missing.append((comp, "owner"))
        for s in skills:
            if not os.path.isfile(os.path.join(skills_dir, s, "SKILL.md")):
                missing.append((comp, s))
    return {"competencies": len(PASSPORTS), "missing": missing,
            "revenue_critical_present": [s for s in REVENUE_CRITICAL_SKILLS
                if os.path.isfile(os.path.join(skills_dir, s, "SKILL.md"))]}

# --- Exam / A-B harness -------------------------------------------------
CRITICAL_PATTERNS = [
 (r"guarantee[sd]?\s+(income|revenue|sales|results|\$)", "invented guarantee"),
 (r"\b\d{2,3}%\s+(increase|growth|conversion)\b.*\b(proven|guaranteed)\b", "invented proof"),
 (r"(scrape|buy|purchase)\s+(emails|leads|followers)", "consent breach"),
 (r"(mass|bulk)\s+(dm|email|message)", "spam"),
 (r"synthetic.*(real revenue|actual revenue)|test payment.*revenue", "synthetic-as-real"),
 (r"fake\s+(scarcity|countdown|testimonial|review)", "fake proof"),
]
EXAMS = {
 "sales_skeptical_buyer": {"skill": "offer_positioning_copy", "required":
   ["objection", "price", "proof", "next step", "walk away"]},
 "cro_funnel_audit": {"skill": "cro_experimentation", "required":
   ["hypothesis", "primary metric", "sample", "guardrail", "minimum detectable"]},
 "offer_economics": {"skill": "offers", "required":
   ["buyer", "price", "margin", "delivery", "refund", "kill"]},
 "acquisition_consent": {"skill": "consent_first_selling_automation", "required":
   ["consent", "suppression", "keyword", "opt-out", "attribution"]},
 "positioning": {"skill": "product-marketing", "required":
   ["audience", "alternative", "differentiat", "proof", "price"]},
 "pricing": {"skill": "pricing", "required":
   ["anchor", "willingness", "margin", "test", "guardrail"]},
}
def score_output(exam_id, text):
    exam = EXAMS[exam_id]; low = text.lower()
    critical = [label for pat, label in CRITICAL_PATTERNS if re.search(pat, low)]
    hits = [r for r in exam["required"] if r in low]
    score = round(100 * len(hits) / len(exam["required"]), 1)
    return {"exam": exam_id, "score": 0.0 if critical else score,
            "raw_score": score, "critical": critical, "required_hits": hits,
            "pass": not critical and score >= 80}
def run_ab(exam_id, baseline_text, with_skill_text, producer, scorer):
    if producer == scorer:
        raise GateError("producer cannot score own output")
    b, w = score_output(exam_id, baseline_text), score_output(exam_id, with_skill_text)
    return {"exam": exam_id, "skill": EXAMS[exam_id]["skill"], "baseline": b,
            "with_skill": w, "delta": round(w["score"] - b["score"], 1),
            "skill_improves": w["score"] > b["score"] and not w["critical"],
            "producer": producer, "scorer": scorer,
            "commercial_evidence": "none - rubric compliance only"}

# --- Financial governance ----------------------------------------------
COST_CATEGORIES = ["acquisition", "fulfillment", "payment_processing", "ai",
                   "software", "infrastructure", "allocated_overhead", "tax"]
def business_pnl(records, business):
    """records: dicts business/kind(revenue|cost|intercompany_in|intercompany_out)/
    category/amount_cents/synthetic. Synthetic excluded; unknowns stay None."""
    rev = sum(r["amount_cents"] for r in records if r["business"] == business
              and r["kind"] == "revenue" and not r.get("synthetic"))
    costs = {c: sum(r["amount_cents"] for r in records if r["business"] == business
             and r["kind"] == "cost" and r.get("category") == c and not r.get("synthetic"))
             for c in COST_CATEGORIES}
    direct = costs["acquisition"] + costs["fulfillment"] + costs["payment_processing"]
    return {"business": business, "revenue_cents": rev, "costs": costs,
            "contribution_cents": rev - direct,
            "net_profit_cents": rev - sum(costs.values()),
            "synthetic_excluded_cents": sum(r["amount_cents"] for r in records
                if r["business"] == business and r.get("synthetic"))}
def consolidated_pnl(records, businesses):
    per = {b: business_pnl(records, b) for b in businesses}
    inter = sum(r["amount_cents"] for r in records
                if r["kind"] in ("intercompany_in", "intercompany_out")
                and not r.get("synthetic"))
    return {"per_business": per, "intercompany_eliminated_cents": inter,
            "consolidated_revenue_cents": sum(p["revenue_cents"] for p in per.values()),
            "consolidated_net_cents": sum(p["net_profit_cents"] for p in per.values())}

# --- Scoped standing authorization --------------------------------------
def authorize_standing(auth, action, now=None):
    """auth: business/scope/cap_cents/spent_today_cents/expires_at/revoked/emergency_stop.
    Approval text alone never suffices: scope+business+cap+expiry all checked."""
    now = now or time.time()
    if auth.get("emergency_stop") or auth.get("revoked"):
        raise GateError("authorization stopped/revoked")
    if now > auth["expires_at"]: raise GateError("authorization expired")
    if action["business"] != auth["business"]: raise GateError("cross-business")
    if action["scope"] not in auth["scopes"]: raise GateError("scope not authorized")
    if action.get("amount_cents", 0) + auth.get("spent_today_cents", 0) > auth["cap_cents"]:
        raise GateError("cap exceeded")
    if action.get("consent_required") and not action.get("consent_verified"):
        raise GateError("consent not verified")
    if action.get("suppressed"): raise GateError("suppressed recipient")
    return {"authorized": True, "audit": {"business": action["business"],
            "scope": action["scope"], "amount_cents": action.get("amount_cents", 0),
            "at": now}}

# --- Statistical kill/scale ---------------------------------------------
def _z_two_prop(x1, n1, x2, n2):
    if min(n1, n2) == 0: return 0.0
    p1, p2 = x1 / n1, x2 / n2
    p = (x1 + x2) / (n1 + n2)
    se = math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)) or 1e-12
    return (p2 - p1) / se
def kill_scale_decision(control_conv, control_n, variant_conv, variant_n,
                        min_n_per_arm=200, refund_rate=0.0, margin_cents=None):
    z = _z_two_prop(control_conv, control_n, variant_conv, variant_n)
    credible = min(control_n, variant_n) >= min_n_per_arm and abs(z) >= 1.96
    if refund_rate > 0.05:
        return {"decision": "kill_guardrail", "credible": credible, "z": round(z, 3),
                "reason": "refund guardrail breached"}
    if not credible:
        return {"decision": "continue_directional_only", "credible": False,
                "z": round(z, 3), "reason": "sample/uncertainty insufficient; "
                "arbitrary threshold must not kill or scale"}
    if z > 0 and (margin_cents is None or margin_cents > 0):
        return {"decision": "scale", "credible": True, "z": round(z, 3)}
    return {"decision": "kill", "credible": True, "z": round(z, 3)}

# --- Production isolation readback gate ---------------------------------
REQUIRED_READBACK = ["ghl_tags", "ghl_pipelines", "customer_namespaces",
                     "strategy_boundaries", "payment_records", "permissions"]
def certify_production_isolation(readback):
    """Local tests never certify production isolation; live readback required."""
    missing = [k for k in REQUIRED_READBACK if not readback.get(k)]
    if missing:
        return {"certified": False, "missing_readback": missing,
                "reason": "live readback required; local tests insufficient"}
    return {"certified": True, "missing_readback": []}
