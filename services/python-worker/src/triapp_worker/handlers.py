from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from .db import WorkerDatabase
from .nexus_worker import BlockedJobError, JobHandler, LeasedNexusJob
from .outbox import OutboxConsumer


def _blocked(code: str, message: str) -> BlockedJobError:
    return BlockedJobError(code, message)


def build_default_handlers(db: WorkerDatabase | None) -> dict[str, JobHandler]:
    """Real deterministic handlers. Anything needing an unconfigured external
    transport/model/approval raises BlockedJobError — never ok:true fake work."""

    def require_db() -> WorkerDatabase:
        if db is None:
            raise _blocked("NOT_CONFIGURED", "DATABASE_URL is required for this handler")
        return db

    def one(sql: str, params: tuple[Any, ...]) -> dict[str, Any] | None:
        return require_db().fetchone(sql, params)

    def count(sql: str, params: tuple[Any, ...]) -> int:
        row = one(sql, params)
        return int(row["c"]) if row else 0

    def enqueue(job: LeasedNexusJob, event_type: str, payload: dict[str, Any]) -> str:
        event_id = f"{event_type}:{job.id}"
        OutboxConsumer(require_db()).enqueue(
            event_id=event_id, workspace_id=job.workspace_id,
            event_type=event_type, payload=payload)
        return event_id

    def diagnostic(job: LeasedNexusJob):
        return {"ok": True, "status": "diagnostic_echo", "job_id": job.id,
                "workspace_id": job.workspace_id, "echo": job.payload.get("echo", "pong"),
                "attempt": job.attempt}, 0

    def fulfillment(job: LeasedNexusJob):
        order_id = str(job.payload.get("orderId", "")).strip()
        if not order_id:
            raise _blocked("VALIDATION_ERROR", "commerce.fulfillment_recovery requires payload.orderId")
        order = one("SELECT id, customer_ref, status, amount_cents FROM orders WHERE id=$1 AND workspace_id=$2",
                    (order_id, job.workspace_id))
        if order is None:
            raise _blocked("ORDER_NOT_FOUND", f"order {order_id} not found in workspace")
        delivery = one("SELECT id, artifact_count, delivered_at FROM delivery_records WHERE order_id=$1 AND workspace_id=$2",
                       (order_id, job.workspace_id))
        if delivery is not None:
            return {"ok": True, "status": "delivery_verified", "order_id": order_id,
                    "delivery_record_id": str(delivery["id"]),
                    "artifact_count": int(delivery["artifact_count"])}, 0
        if str(order["status"]) not in {"payment_verified", "fulfilled"}:
            raise _blocked("PAYMENT_NOT_VERIFIED", f"order status is {order['status']}; delivery blocked")
        event_id = enqueue(job, "fulfillment.delivery_required",
                           {"orderId": order_id, "customerRef": str(order["customer_ref"])})
        return {"ok": True, "status": "delivery_action_enqueued_not_delivered",
                "order_id": order_id, "outbox_event_id": event_id,
                "requires_artifact_checksum": True}, 0

    def inbox(job: LeasedNexusJob):
        conv_id = str(job.payload.get("conversationId", "")).strip()
        if not conv_id:
            raise _blocked("VALIDATION_ERROR", "inbox.urgent_triage requires payload.conversationId")
        conv = one("""SELECT id, intent, urgency, approval_status, draft_reply
                      FROM customer_conversations WHERE id=$1 AND workspace_id=$2""",
                   (conv_id, job.workspace_id))
        if conv is None:
            raise _blocked("CONVERSATION_NOT_FOUND", f"conversation {conv_id} not found in workspace")
        require_db().execute(
            "UPDATE customer_conversations SET approval_status='escalated', assigned_agent_id='hermes-triage', updated_at=$1 WHERE id=$2 AND workspace_id=$3",
            (datetime.now(timezone.utc).isoformat(), conv_id, job.workspace_id))
        event_id = enqueue(job, "inbox.owner_escalation_required",
                           {"conversationId": conv_id, "intent": str(conv["intent"]),
                            "urgency": str(conv["urgency"])})
        return {"ok": True, "status": "escalated_to_owner_no_message_sent",
                "conversation_id": conv_id, "intent": str(conv["intent"]),
                "urgency": str(conv["urgency"]), "outbox_event_id": event_id,
                "existing_draft_requires_approval": bool(conv["draft_reply"])}, 0

    def aggregates(job: LeasedNexusJob) -> dict[str, Any]:
        ws = job.workspace_id
        revenue = one("""SELECT COALESCE(SUM(amount_cents),0) AS c FROM financial_transactions
                         WHERE workspace_id=$1 AND category='collected_revenue' AND verified=1""", (ws,))
        return {
            "verified_collected_revenue_cents": int(revenue["c"]) if revenue else 0,
            "paid_orders": count("SELECT COUNT(*) AS c FROM orders WHERE workspace_id=$1 AND status IN ('payment_verified','fulfilled')", (ws,)),
            "qualified_leads": count("SELECT COUNT(*) AS c FROM sales_leads WHERE workspace_id=$1 AND stage IN ('qualified','proposal_prepared','contacted','booked')", (ws,)),
            "pending_approvals": count("SELECT COUNT(*) AS c FROM approval_requests WHERE workspace_id=$1 AND status='pending'", (ws,)),
            "pending_jobs": count("SELECT COUNT(*) AS c FROM nexus_jobs WHERE workspace_id=$1 AND status='pending'", (ws,)),
            "failed_jobs": count("SELECT COUNT(*) AS c FROM nexus_jobs WHERE workspace_id=$1 AND status='failed'", (ws,)),
            "dead_letter_events": count("SELECT COUNT(*) AS c FROM event_outbox WHERE workspace_id=$1 AND status='dead_letter'", (ws,)),
        }

    def wealth(job: LeasedNexusJob):
        return {"ok": True, "status": "snapshot_computed_from_db", "workspace_id": job.workspace_id,
                **aggregates(job), "revenue_label": "verified_only"}, 0

    def finance(job: LeasedNexusJob):
        ws = job.workspace_id
        held = one("SELECT COALESCE(SUM(reserved_cents),0) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='held'", (ws,))
        settled = one("SELECT COALESCE(SUM(COALESCE(settled_cents,0)),0) AS c FROM budget_reservations WHERE workspace_id=$1 AND status='committed'", (ws,))
        return {"ok": True, "status": "reconciled_from_db", "workspace_id": ws,
                "date": str(job.payload.get("date", datetime.now(timezone.utc).date().isoformat())),
                "held_cents": int(held["c"]) if held else 0,
                "settled_cents": int(settled["c"]) if settled else 0,
                **aggregates(job), "prepaid_only_enforced": True}, 0

    def sentinel(job: LeasedNexusJob):
        target = str(job.payload.get("targetRef", "")).strip()
        if not target:
            raise _blocked("VALIDATION_ERROR", "sentinel.integrity_audit requires payload.targetRef")
        evidence = hashlib.sha256(json.dumps(
            {"job_id": job.id, "workspace_id": job.workspace_id, "target_ref": target,
             "payload": job.payload}, sort_keys=True, default=str).encode()).hexdigest()
        return {"ok": True, "status": "evidence_prepared_requires_independent_sentinel",
                "target_ref": target, "evidence_sha256": evidence,
                "independent_verification_claimed": False}, 0

    def memory_hygiene(job: LeasedNexusJob):
        retention = int(job.payload.get("retentionDays", 90))
        if retention < 1:
            raise _blocked("VALIDATION_ERROR", "memory.hygiene_sweep requires retentionDays >= 1")
        cutoff = (datetime.now(timezone.utc) - timedelta(days=retention)).isoformat()
        rows = require_db().fetchall(
            """SELECT id FROM memory_records WHERE workspace_id=$1 AND archived=0
               AND sensitivity <> 'owner_private' AND created_at < $2
               ORDER BY created_at ASC LIMIT 100""", (job.workspace_id, cutoff))
        for row in rows:
            require_db().execute("UPDATE memory_records SET archived=1 WHERE id=$1 AND workspace_id=$2",
                                 (str(row["id"]), job.workspace_id))
        return {"ok": True, "status": "expired_memories_archived", "archived_count": len(rows),
                "retention_days": retention, "owner_private_preserved": True,
                "bounded_limit": 100}, 0

    def revenue_health(job: LeasedNexusJob):
        return {"ok": True, "status": "pipeline_snapshot_from_db", **aggregates(job),
                "fabricated_metrics_blocked": True}, 0

    def youtube(job: LeasedNexusJob):
        plan_id = str(job.payload.get("planId", "")).strip()
        if not plan_id:
            raise _blocked("VALIDATION_ERROR", "youtube.production_pipeline_tick requires payload.planId")
        plan = one("SELECT id, stage, rights_validated, verified_ad_revenue_cents FROM youtube_production_plans WHERE id=$1 AND workspace_id=$2",
                   (plan_id, job.workspace_id))
        if plan is None:
            raise _blocked("PLAN_NOT_FOUND", f"youtube plan {plan_id} not found in workspace")
        if not bool(plan["rights_validated"]):
            raise _blocked("RIGHTS_NOT_VALIDATED", "asset-level rights_validated is false in DB")
        event_id = enqueue(job, "youtube.sentinel_review_required", {"planId": plan_id})
        return {"ok": True, "status": "queued_for_sentinel_not_published", "plan_id": plan_id,
                "stage": str(plan["stage"]), "outbox_event_id": event_id,
                "verified_ad_revenue_cents": int(plan["verified_ad_revenue_cents"])}, 0

    def social(job: LeasedNexusJob):
        post_id = str(job.payload.get("postId", "")).strip()
        receipt = str(job.payload.get("platformReceiptId", "")).strip()
        if not post_id:
            raise _blocked("VALIDATION_ERROR", "social.distribution_reconcile requires payload.postId")
        row = one("""SELECT id, status, external_post_id, channel FROM publication_schedules
                     WHERE workspace_id=$1 AND (id=$2 OR external_post_id=$2)""",
                  (job.workspace_id, post_id))
        if row is None:
            raise _blocked("PUBLICATION_NOT_FOUND", f"publication {post_id} not found in workspace")
        verified = bool(receipt) and str(row["external_post_id"] or "") == receipt and str(row["status"]) == "published"
        return {"ok": True, "status": "verified_published" if verified else "scheduled_unverified",
                "publication_id": str(row["id"]), "channel": str(row["channel"]),
                "db_status": str(row["status"]), "platform_receipt_id": receipt or None}, 0

    def health(job: LeasedNexusJob):
        return {"ok": True, "status": "health_snapshot_from_db", **aggregates(job),
                "fresh_heartbeats": count("SELECT COUNT(*) AS c FROM worker_heartbeats WHERE last_seen_at >= $1",
                                          ((datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat(),))}, 0

    def recover_leases(job: LeasedNexusJob):
        now = datetime.now(timezone.utc)
        rows = require_db().fetchall(
            """SELECT id FROM nexus_jobs WHERE workspace_id=$1 AND status='leased'
               AND lease_expires_at IS NOT NULL AND lease_expires_at <= $2 AND id <> $3 LIMIT 50""",
            (job.workspace_id, now.isoformat(), job.id))
        for row in rows:
            require_db().execute(
                "UPDATE nexus_jobs SET status='pending', leased_by=NULL, lease_expires_at=NULL, updated_at=$1 WHERE id=$2 AND workspace_id=$3 AND status='leased'",
                (now.isoformat(), str(row["id"]), job.workspace_id))
        return {"ok": True, "status": "stale_leases_recovered", "recovered_count": len(rows),
                "bounded_limit": 50}, 0

    def apex_snapshot(job: LeasedNexusJob):
        data = aggregates(job)
        alerts = []
        if data["dead_letter_events"]:
            alerts.append("dead_letter_events_present")
        if data["failed_jobs"]:
            alerts.append("failed_jobs_present")
        if data["pending_approvals"]:
            alerts.append("pending_approvals_present")
        return {"ok": True, "status": "apex_snapshot_from_real_state", **data, "alerts": alerts}, 0

    def learning_evaluate(job: LeasedNexusJob):
        exp_id = str(job.payload.get("experimentId", "")).strip()
        if not exp_id:
            raise _blocked("VALIDATION_ERROR", "learning.experiment_evaluate requires payload.experimentId")
        row = one("""SELECT id, champion_score, challenger_score, sample_size, winner, status
                     FROM experiments WHERE id=$1 AND workspace_id=$2""", (exp_id, job.workspace_id))
        if row is None:
            raise _blocked("EXPERIMENT_NOT_FOUND", f"experiment {exp_id} not found")
        sample = int(row["sample_size"]); champ = float(row["champion_score"]); chall = float(row["challenger_score"])
        winner = "inconclusive"
        if sample >= 20 and chall > champ * 1.05:
            winner = "challenger"
        elif sample >= 20 and champ >= chall:
            winner = "champion"
        return {"ok": True, "status": "evaluated_not_applied_approval_required",
                "experiment_id": exp_id, "computed_winner": winner, "sample_size": sample,
                "db_status": str(row["status"])}, 0

    def hermes_checkpoint(job: LeasedNexusJob):
        session_id = str(job.payload.get("sessionId", "")).strip()
        if not session_id:
            raise _blocked("VALIDATION_ERROR", "hermes.session_checkpoint requires payload.sessionId")
        row = one("SELECT id, status FROM hermes_sessions WHERE id=$1 AND workspace_id=$2",
                  (session_id, job.workspace_id))
        if row is None:
            raise _blocked("SESSION_NOT_FOUND", f"hermes session {session_id} not found")
        if str(row["status"]) == "closed":
            raise _blocked("SESSION_CLOSED", "closed Hermes session cannot checkpoint")
        now = datetime.now(timezone.utc).isoformat()
        require_db().execute("UPDATE hermes_sessions SET updated_at=$1 WHERE id=$2 AND workspace_id=$3",
                             (now, session_id, job.workspace_id))
        return {"ok": True, "status": "session_checkpoint_persisted", "session_id": session_id,
                "checkpointed_at": now}, 0

    def delivery_scan(job: LeasedNexusJob):
        if str(job.payload.get("orderId", "")).strip():
            return fulfillment(job)
        undelivered = count(
            """SELECT COUNT(*) AS c FROM orders o WHERE o.workspace_id=$1
               AND o.status IN ('payment_verified','fulfilled')
               AND NOT EXISTS (SELECT 1 FROM delivery_records d
                               WHERE d.order_id=o.id AND d.workspace_id=o.workspace_id)""",
            (job.workspace_id,))
        return {"ok": True, "status": "delivery_scan_completed",
                "paid_undelivered_orders": undelivered, "external_action_taken": False}, 0

    def knowledge_freshness(job: LeasedNexusJob):
        stale_days = int(job.payload.get("staleDays", 90))
        if stale_days < 1:
            raise _blocked("VALIDATION_ERROR", "knowledge.freshness requires staleDays >= 1")
        cutoff = (datetime.now(timezone.utc) - timedelta(days=stale_days)).isoformat()
        stale = count("SELECT COUNT(*) AS c FROM memory_records WHERE workspace_id=$1 AND archived=0 AND created_at < $2",
                      (job.workspace_id, cutoff))
        low = count("SELECT COUNT(*) AS c FROM memory_records WHERE workspace_id=$1 AND archived=0 AND confidence < 0.5",
                    (job.workspace_id,))
        docs = count("SELECT COUNT(*) AS c FROM knowledge_documents WHERE workspace_id=$1", (job.workspace_id,))
        return {"ok": True, "status": "knowledge_freshness_audited", "stale_memories": stale,
                "low_confidence_memories": low, "knowledge_documents": docs,
                "archived_count": 0, "requires_owner_review": bool(stale or low)}, 0

    def finance_recon(job: LeasedNexusJob):
        return finance(job)

    def unit_economics(job: LeasedNexusJob):
        data = aggregates(job)
        expenses = count(
            """SELECT COALESCE(SUM(amount_cents),0) AS c FROM financial_transactions
               WHERE workspace_id=$1 AND category='operating_expense' AND verified=1""",
            (job.workspace_id,))
        paid = data["paid_orders"]
        revenue = data["verified_collected_revenue_cents"]
        return {"ok": True, "status": "unit_economics_from_verified_ledger",
                "verified_collected_revenue_cents": revenue,
                "verified_operating_expense_cents": expenses,
                "net_verified_cents": revenue - expenses, "paid_orders": paid,
                "revenue_per_paid_order_cents": (revenue // paid) if paid else None,
                "cac_cents": None}, 0

    def review(status: str):
        def handler(job: LeasedNexusJob):
            return {"ok": True, "status": status, "workspace_id": job.workspace_id,
                    "review_only": True, "external_action_taken": False, **aggregates(job)}, 0
        return handler

    def sandbox(job: LeasedNexusJob):
        if job.payload.get("synthetic") is not True:
            raise _blocked("SYNTHETIC_LABEL_REQUIRED", "sandbox scenarios require payload.synthetic=true")
        visitors = int(job.payload.get("visitors", 0))
        if visitors < 0 or visitors > 100000:
            raise _blocked("VALIDATION_ERROR", "visitors must be 0..100000")
        leads = visitors // 10
        return {"ok": True, "status": "synthetic_scenario_computed", "synthetic": True,
                "label": "SANDBOX_SYNTHETIC_NOT_REVENUE", "visitors": visitors,
                "synthetic_leads": leads, "revenue_cents": 0, "revenue_usd": 0}, 0

    def blocked_handler(code: str, message: str) -> JobHandler:
        def handler(job: LeasedNexusJob):
            raise _blocked(code, message)
        return handler

    handlers: dict[str, JobHandler] = {
        "system.diagnostic.ping": diagnostic,
        "commerce.fulfillment_recovery": fulfillment,
        "customer.delivery": delivery_scan,
        "fulfillment.digital-product": delivery_scan,
        "inbox.urgent_triage": inbox,
        "operations.inbox-review": inbox,
        "wealth.weekly_review": wealth,
        "apex.weekly_review": wealth,
        "finance.daily_reconciliation": finance,
        "finance.reconciliation": finance,
        "finance.daily-reconciliation": finance,
        "finance.budget-monitoring": finance,
        "sentinel.integrity_audit": sentinel,
        "memory.hygiene_sweep": memory_hygiene,
        "memory.expiration_sweep": memory_hygiene,
        "knowledge.freshness": knowledge_freshness,
        "revenue.pipeline_health_check": revenue_health,
        "sales.pipeline_inspection": revenue_health,
        "youtube.production_pipeline_tick": youtube,
        "social.distribution_reconcile": social,
        "system.health-check": health,
        "providers.health": health,
        "worker.heartbeat": health,
        "nexus.failed_job_recovery": recover_leases,
        "system.worker-recovery": recover_leases,
        "apex.morning_briefing": apex_snapshot,
        "apex.evening_review": apex_snapshot,
        "executive.morning-briefing": apex_snapshot,
        "executive.evening-review": apex_snapshot,
        "learning.experiment_evaluate": learning_evaluate,
        "revenue.experiment-review": learning_evaluate,
        "hermes.session_checkpoint": hermes_checkpoint,
        "sandbox.scenario": sandbox,
        "finance.profitability_analysis": unit_economics,
        "finance.unknown-cost-recovery": finance_recon,
        "revenue.unit-economics": unit_economics,
        "revenue.payment-reconciliation": finance_recon,
        "payment.verification": review("payment_verification_review_from_db"),
        "revenue.daily-review": apex_snapshot,
        "system.scheduler-recovery": recover_leases,
        "youtube.performance-deep-dive": review("youtube_review_from_db"),
        "commercial.prospect-qualification": review("prospect_qualification_review_from_db"),
        "revenue.prospect-normalization": review("prospect_normalization_review_from_db"),
        "revenue.prospect-qualification": review("prospect_qualification_review_from_db"),
        "revenue.brand-intelligence-pack": review("brand_pack_inputs_review_from_db"),
        "revenue.acquisition-business-case": review("business_case_inputs_review_from_db"),
        "revenue.communication-eligibility": review("communication_eligibility_review_from_db"),
        "revenue.outreach-draft": review("outreach_draft_inputs_review_no_message_sent"),
        "revenue.response-classification": review("response_classification_review_from_db"),
        "revenue.discovery-call-preparation": review("discovery_briefing_inputs_review_from_db"),
        "revenue.discovery-call-analysis": review("discovery_analysis_review_from_db"),
        "revenue.offer-selection": review("offer_selection_review_from_db"),
        "revenue.checkout-preparation": review("checkout_preparation_review_no_charge_created"),
        "revenue.paid-production-activation": review("paid_production_activation_review_from_db"),
        "revenue.production-mission": review("production_mission_review_from_db"),
        "revenue.preview-quality-review": review("preview_quality_review_requires_independent_sentinel"),
        "revenue.quality-certification": review("quality_review_requires_independent_sentinel"),
        "product.quality-certification": review("quality_review_requires_independent_sentinel"),
        "creative.semantic-inspection": review("semantic_inspection_requires_independent_sentinel"),
        "revenue.revision-management": review("revision_review_from_db"),
        "revenue.customer-feedback": review("customer_feedback_review_from_db"),
        "revenue.repeat-order-review": review("repeat_order_review_from_db"),
        "revenue.referral-management": review("referral_review_from_db"),
        "revenue.seven-day-pilot-review": review("seven_day_pilot_review_from_db"),
        "product.opportunity-discovery": review("opportunity_review_from_db"),
        "commercial.opportunity-review": review("opportunity_review_from_db"),
        "commercial.client-onboarding": review("client_onboarding_review_from_db"),
        "operations.skill-certification": review("skill_certification_review_requires_independent_sentinel"),
        "operations.automation-roi-review": unit_economics,
        # Explicitly blocked: no verified transport/model/approval in worker.
        "outbox.dispatch": blocked_handler("NOT_CONFIGURED", "outbox drain runs via scheduler/sink, not as a job"),
        "ghl.sync": blocked_handler("NOT_CONFIGURED", "GHL transport not configured in python worker"),
        "content.planning": blocked_handler("NOT_CONFIGURED", "model gateway not configured in python worker"),
        "social.publishing": blocked_handler("APPROVAL_REQUIRED", "social publishing requires owner approval + verified transport"),
        "youtube.analytics": blocked_handler("NOT_CONFIGURED", "YouTube analytics transport not configured"),
        "market.intelligence": blocked_handler("NOT_CONFIGURED", "market data/model transport not configured"),
        "backup.verification": blocked_handler("NOT_CONFIGURED", "backup bundle path not configured in worker"),
        "system.backup-verification": blocked_handler("NOT_CONFIGURED", "backup bundle path not configured in worker"),
        "skills.regression": blocked_handler("NOT_CONFIGURED", "skill regression runner not configured in worker"),
        "webhooks.reconciliation": blocked_handler("NOT_CONFIGURED", "provider webhook reconciliation transport not configured"),
        "nexus.due_missions": blocked_handler("NOT_CONFIGURED", "mission dispatch is owned by TS scheduler/NEXUS submit path"),
        "commercial.crm-upsert": blocked_handler("NOT_CONFIGURED", "GHL transport not configured in python worker"),
        "marketing.content-strategy": blocked_handler("NOT_CONFIGURED", "model gateway catalog not configured for content strategy"),
        "youtube.channel-intelligence": blocked_handler("NOT_CONFIGURED", "YouTube analytics transport not configured"),
        "commercial.prospect-discovery": blocked_handler("NOT_CONFIGURED", "prospect discovery requires an authorized external source transport"),
        "revenue.market-opportunity-discovery": blocked_handler("NOT_CONFIGURED", "market data/model transport not configured"),
        "revenue.business-discovery": blocked_handler("NOT_CONFIGURED", "business discovery requires an authorized external source transport"),
        "payment.webhook-intake": blocked_handler("NOT_CONFIGURED", "webhook intake is an HTTP ingress, not a worker job"),
        "creative.image-generation": blocked_handler("APPROVAL_REQUIRED", "image generation requires owner approval + verified model catalog"),
        "creative.video-generation": blocked_handler("APPROVAL_REQUIRED", "video generation requires owner approval + verified model catalog"),
        "youtube.postproduction": blocked_handler("APPROVAL_REQUIRED", "postproduction requires owner approval + media pipeline transport"),
        "revenue.authorized-delivery": blocked_handler("APPROVAL_REQUIRED", "external delivery requires owner approval + verified Hermes transport"),
        "revenue.customer-delivery": blocked_handler("APPROVAL_REQUIRED", "external delivery requires owner approval + verified Hermes transport"),
        "revenue.private-presentation": blocked_handler("APPROVAL_REQUIRED", "external presentation delivery requires owner approval + verified transport"),
        "commercial.proposal-generation": blocked_handler("APPROVAL_REQUIRED", "proposal generation requires owner approval + model catalog"),
        "revenue.proposal-generation": blocked_handler("APPROVAL_REQUIRED", "proposal generation requires owner approval + model catalog"),
        "revenue.creative-preview": blocked_handler("APPROVAL_REQUIRED", "creative preview requires owner approval + model catalog"),
        "operations.skill-creation": blocked_handler("APPROVAL_REQUIRED", "skill creation requires owner approval"),
        "engineering.release-certification": blocked_handler("APPROVAL_REQUIRED", "release certification requires owner approval + independent SENTINEL"),
        "revenue.strategy-improvement": blocked_handler("APPROVAL_REQUIRED", "strategy changes require owner approval"),
        "revenue.follow-up-review": blocked_handler("APPROVAL_REQUIRED", "external follow-up requires owner approval + verified transport"),
        "revenue.subscription-opportunity": blocked_handler("APPROVAL_REQUIRED", "subscription offers require owner approval"),
        "revenue.portfolio-authorization": blocked_handler("APPROVAL_REQUIRED", "portfolio use requires explicit customer consent + owner approval"),
        "executive.approval-escalation": blocked_handler("APPROVAL_REQUIRED", "approval escalation delivery requires owner approval + verified transport"),
        "payment.refund-review": blocked_handler("APPROVAL_REQUIRED", "refunds require owner approval + payment processor transport"),
        "payment.dispute-review": blocked_handler("APPROVAL_REQUIRED", "dispute handling requires owner approval + payment processor transport"),
    }
    return handlers
