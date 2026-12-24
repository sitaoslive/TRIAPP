# Missing implement/connect — 2026-12-24

Fresh check vs main `b26e12e`, staging live `fc07ea5` (ready/DB up,
enterprise unauth = Unauthorized, verified 2026-12-24T18:24Z), Blueprint V5.

## Wired this pass
NEXUS proposal bridge (`apps/api/src/modules/providers/nexus-proposal-bridge.ts`):
the only path from model-emitted tool proposals (Claude = replaceable
provider) toward execution. Strict parse (malformed batch rejected whole,
never repaired), policy validation via claude-contract (scope, excluded
Atomé/LEX/personal, allowlist, approval for irreversible, secret rejection),
idempotency dedupe within batch + replayed keys, prepaid budget decremented
across the batch, hash-chained execution receipts with tamper detection.
Bridge never executes; validated proposals queue as `awaiting_nexus`,
NEXUS remains sole execution authority. 6 tests.

## Still missing, prioritized (owner gate in brackets)
P0: product promise match; HighLevel attachment readback [owner sitting];
funnel LIVE uncertified, no traffic [owner decision]; `/book` + homepage
media [Lovable/GHL fix]; staging deploy of main beyond `fc07ea5`
[Render lane].
P1: automation synthetic proof live; Jarvis PWA enterprise reads +
authenticated smoke [Samsung NC-02]; Contabo host-key → tunnel → 24/7
[fingerprint]; rate-limit store root cause; heroes ≥92/≥95 [exact batch];
first verified settled sale.
P2: provider commissioning cost readback [secret drawer]; 71-record
registry import; 126 skills license + blind A/B [private storage];
stale PR salvage #50/#45, dependabot regen [workflow owner-apply];
autonomy soak 24h/72h/7d.
P3: blueprint 4,112-path disposition; renewals [keep vs cancel].

Production NO-GO, revenue USD 0.
