# Pull-request consolidation disposition — 2026-12-20

Canonical target: PR #12, `release/trinity-consolidated` → `main`. Starting reviewed remote
head: `c35a1ace401f0ee8873148d823181ca8051de1d7`.
Original candidate heads remain preserved. A path or ancestor match does not itself certify
functional equivalence or authorize deployment.

| Original PR | Tip | Git ancestry in consolidated candidate | Disposition |
|---|---|---|---|
| #1 launch integrity | a0561e0 | No | Reconciled safety boundaries; retain pending final acceptance |
| #2 adaptive optimizer | 4ab7013 | No | Reconciled optimizer/admission, Render transport and credential contracts; retain pending final acceptance |
| #4 audit remediation | 59f40f9 | No | Exact publication approval and resource pagination restored; keep branch until canonical merge verified |
| #5 GHL remediation | 258f0e6 | No | Newer GHL/media/worker/native candidate used in Part IV; retain pending final acceptance |
| #6 Part IV | c72c0bd | Yes | Included; separate merge unnecessary |
| #7 SENTINEL boundary | 307180d | Yes | Included; separate merge unnecessary |
| #9 commercial sandbox | 98232ee | Yes | Included; separate merge unnecessary |
| #10 Part 20 | 8aed1c5 | Yes | Included; separate merge unnecessary |
| #11 profit hardening | b06924d | Yes | Included; separate merge unnecessary |

## Specific reviewed changes

- #1: All 33 changed paths exist in the candidate. Shared PostgreSQL transaction lock
  protects reserve, settle, release and recovery; server-verified paid holds are not
  released simply because a timeout expired. Current worker bearer authentication replaces
  the older custom-secret header; the sandbox and tests use the current contract. Production
  prepaid-only admission remains fail-closed.
- #2: All 46 changed paths exist. Reviewed model policy, authenticated catalogue, explicit
  free-lane quotas, durable dispatch admission, cross-lane replay rejection, scoped cache and
  paid fallback opt-in remain. Cache-write failure is now explicit and does not trigger a
  provider retry. The source table count increased from 87 to 88; the strict schema parity
  tests were updated. A free route with reviewed no-overage policy can report unknown actual
  cost rather than fabricate zero; APEX mission release separately requires an explicit
  zero-cost receipt. No external provider commissioning is implied.
- #4/#5: All 43/44 changed paths exist. The consolidated candidate uses trusted GHL
  publication readback and Stripe capture/fee readback, workspace-scoped stale recovery,
  current independent inspection, owner-bound native session, and lifetime vs Colombia
  month-to-date profit separation. Older stale or foreign CRM mapping requests return
  conflicts without overwriting the trusted existing mapping. The previous fail-closed
  funnel publication gate is retained; live visual funnel publication is not certified.
  Restored the missing exact publication payload authorization and replay check in
  `c35a1ace`. This increment restores individually selected, bounded product/funnel
  inventory pages alongside the aggregate summary; both use one sanitizer and the
  existing GHL workspace binding. Foreign or duplicate records and unsuccessful commercial
  inventory responses fail closed. Selected pages do not imply full account inventory.
- #6/#7/#9/#10/#11: actual Git ancestry proves their commits are in PR #12, not just
  filename overlap. Subsequent strengthening and integrated runtime tests remain necessary.

## Closure rules

Do not merge the older branches separately: the four non-ancestor candidates overlap the
same sources and naïve merges conflict. A final semantic review must account for every
remaining non-identical behavior and the exact latest-head CI result. Do not treat this
checkpoint as complete equivalence certification. Before any merge, verify production
automatic deployment and protected-environment restrictions, and follow owner authorization
and acceptance requirements. After an authorized canonical merge, verify the merged tree
and ancestry, then close superseded PRs with traceable evidence; preserve branches.

External provider credentials, production GHL/Stripe/Supabase/Render operation and actual
Samsung device acceptance are not established by source inclusion or synthetic tests.

## Governed execution follow-up

The consolidated NEXUS/Hermes/SENTINEL and scheduling implementations now bind
reused jobs to the exact persisted execution identity and input, exclude reserved
protocol jobs from generic worker leasing, and require current independent
inspection for replay recovery. Concurrent schedule runners do not consume an
active occurrence; only verified completion is counted as executed. The Python
worker no longer treats estimated costs as actual provider charges and rejects
stale lease outcomes. Legacy pending protocol records without the new binding
fail closed and need explicit reconciliation; no migration or destructive
cleanup is performed. TypeScript payment-settlement versus terminal-state
atomicity and interrupted execution recovery still require additional review.
These improvements do not establish semantic equivalence for all older PRs.

The subsequent transaction hardening makes terminal NEXUS state, budget
settlement/release and relevant outbox events atomic. Injected event failures
verify rollback of both job and reservation. Caught executor exceptions
retire the acquired lease as failed without releasing uncertain costs.
Hard process interruption and external-effect ambiguity remain separate
reconciliation requirements. No live deployment gate has been waived.

Governed hard-crash follow-up: expired protocol jobs no longer auto-replay,
including zero-cost executors that may have written durable effects. Recovery
marks them failed with a reconciliation-required reason, retains reservations,
and emits a distinct durable event. The scheduled occurrence is preserved for
review rather than skipped/consumed. This is a conservative fail-closed
recovery path, not an automatic reconciliation of external effects.

PR #2 optimizer follow-up: paid dispatch admission and reservation are atomic,
as are settlement and completed dispatch state. Unfunded admission does not
consume an unsubmitted dispatch; a failed/ambiguous submitted call retains its
reservation and cannot replay. This preserves free-first and explicit paid
fallback policy without changing schema or provider contracts.
