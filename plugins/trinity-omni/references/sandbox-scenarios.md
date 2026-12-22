# Integrated sandbox scenario catalog
First verify isolated test project/account/identity, credentials, DB, queue, cache, storage, allowlisted egress and disabled production charges/messages/publication. Seed only synthetic data. Real sandbox-provider checks require explicit authority; otherwise label simulation. Preflight tests must prove denied live egress and forbidden side effects.

| Scenario | Required actual assertion |
|---|---|
| Owner request → task | Authorized scope, actual result and evidence; deny customer access |
| Delegated execution | Inherited narrower policy, deadline and budget; bounded recursion |
| Memory and restart | Correct scoped recall, correction, no cross-project retrieval |
| New project | Isolated roles/data/storage/CRM mapping/budget, existing projects unchanged |
| Opportunity | Source/evidence, uncertainty, rank and stop rule; no fake revenue |
| Product/offer | Actual reviewed deliverable, valid SKU/price/entitlement |
| UI/funnel/lead | Working CTA, validation, consent, unique CRM record |
| Test payment | Signature, amount, currency, project, durable order |
| Fulfillment | Correct entitlement/delivery once under parallel webhook replay |
| Support/refund | Scoped support and mock/test authorized refund, no real effects |
| Reconciliation | Ledger matches test receipt/fees/refunds, synthetic not actual |
| Media | Actual file/QA if available, private hash, denied cross-project read |
| Schedule/draft | Exact approval version; no unauthorized publish; reconcile timeout |
| Provider failures | 429/5xx/auth expired/network timeout; bounded fallback |
| Budget concurrency | Atomic reservation; insufficient credit blocks, no topups |
| Events | Invalid signature, duplicate/delayed/out-of-order events handled |
| Worker recovery | Crash after provider effect then reconcile before retry |
| Main/backup | Single logical operation, leased ownership and checkpoint |
| Mobile | Auth/voice/network, widget destination/rapid taps/recreation, test notification |
| Office | Scoped inbox/calendar/transcript→draft, no unintended send |
| Security | Role/project/IDOR/RLS/storage/cache/tool denial and injection resistance |
| Approval | Revoked/expired/changed payload blocks external effect |
| Staging rollback | Exact artifact and safe database recovery in authorized scope |
| Restore | Isolated backup restore integrity, auth and smoke |
| Full loop | Discover→product→lead→test payment→delivery→support→finance→learning |

Capture per-scenario revision/environment, expected vs observed, exact commands, artifact and verification tier. Test both happy path and failure/no-side-effect cases. Emulator, simulation, staging and live are distinct.
