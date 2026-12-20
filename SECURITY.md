# Security Policy — TRINITY REBIRTH (`TRIAPP`)

Status labels are exact: **implemented + sandbox-tested** means code and
automated tests in this repo; nothing here is **live-verified** against
Supabase/Render/providers until the owner authorizes live checks. Counts
(tables/routes/migrations) live only in `docs/operations/COUNTS.generated.json`
(generated, with git SHA) — do not copy numbers into prose.

## Controls implemented and sandbox-tested

1. **Fail-closed defaults.** Unauthenticated/unauthorized requests, unverified
   webhooks, and unconfigured providers are rejected, not faked
   (`apps/api/test/remediation-a-security-finance.test.ts`,
   `apps/api/test/phase2-security.test.ts`).
2. **No caller-supplied verification (C-007).** Webhook secrets come from
   server config (`TRINITY_WEBHOOK_SECRETS_JSON`); prepaid wallet evidence is
   server-registered; payment evidence is the signed Stripe webhook.
   Caller booleans (`prepaidWalletVerified`, `approvedByOwner`,
   `paymentSignatureVerified`) are honored only under `NODE_ENV=test`.
3. **Approvals gate execution (C-008).** Paid reservations, governed tools,
   approval-required workflows/schedules, and learning apply/rollback require
   a single-use, expiring approval bound to workspace/action/target/payload
   hash/cost. Separation of duties applies when another owner exists;
   single-owner self-approval is audit-logged as such.
4. **Prepaid-only USD 5/day.** Global aggregate cap (500 cents) with atomic
   reservations; unknown cost is blocked. No top-up path exists in code.
5. **SSRF guard (C-018).** Credentialed outbound calls require https to a
   public, allowlisted host; redirects are refused (`redirect: "error"`;
   Android `instanceFollowRedirects=false`). Sole exception: `NODE_ENV=test`
   loopback mock servers.
6. **Prompt-injection defense in depth (C-017).** Normalization + ES/EN
   signal detection, untrusted content delimited as data, suspicious facts
   quarantined from agent context. The hard boundary is tool allowlists +
   approvals + budget, not the scanner.
7. **LEX isolation (C-016, partial).** Handoffs use enumerated status codes,
   length-capped summaries, broad PII/name rejection, and briefings expose
   only ref/urgency/deadline/status. Designating LEX workspaces via
   `TRINITY_LEX_WORKSPACE_IDS` is an owner action; until set, that check is
   not enforced.
8. **Rate limit / CORS (C-023, A-019 partial).** Per-principal/IP buckets
   (api/auth/webhook/preflight separated), exact-origin CORS (closed in
   staging/production unless configured). Default store is single-instance
   in-memory; multi-instance consistency requires injecting a shared
   `RateLimitStore` — not yet deployed.
9. **Secret hygiene (C-019).** `.env.example` lists only variables code
   reads; unused credentials are named in a do-not-set comment. `.gitignore`
   covers env files, keystores, service-account JSON, and private keys.
   `npm run lint:guards` scans for hardcoded secrets/placeholders.

## Not claimed

- RLS coverage, migration state, and provider behavior on live
  Supabase/Render: **not live-verified** (owner authorization + credentials
  required). RLS policies exist in migrations; their live effect is unproven.
- Multi-instance rate limiting, shared approval/wallet stores beyond the DB,
  and Android behavior on a physical device: not verified.
- Production readiness: see the audit verdict; this file does not certify GO.

## Reporting Security Issues

Report suspected vulnerabilities or credential exposures directly to the
project owner and immediately activate the relevant emergency halt scope
before rotating affected credentials.
