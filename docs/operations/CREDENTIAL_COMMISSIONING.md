# Credential Commissioning — ACA / DataForSEO / GSC (2026-12-22)

Readiness wiring implemented in
`apps/api/src/modules/ventures/commissioning.ts` +
`GET /v1/ventures/commissioning` (configured yes/no only, secret values
never returned, zero network calls, fail-closed). No credentials exist
yet; nothing here spends, sends, or publishes. Production NO-GO.

**Storage rule:** secrets only in server secret stores (Render /
Supabase). Never in git, never in chat. `.env.example` placeholders
only. Confirm to the agent only as "stored" — never send values.

## ACA (Automated Client Acquisition)

Preferred: **MCP OAuth** — no stored secret.
1. Create/confirm ACA workspace (hosted Operator $67/mo if subscribing;
   FSL terms: internal/agency/client use, no competing resale).
2. Connect via MCP OAuth; verify the consent-screen scopes (no
   documented read-only subset — check before granting).
3. Set `ACA_ENABLED=true`, `ACA_MCP_URL`, `ACA_WORKSPACE_ID` in server
   secrets. Leave `ACA_OUTBOUND_ENABLED=false` — outbound stays
   disabled in Trinity regardless of credentials; drafts are staged
   for human review, activation is never via connector.
4. CLI token (`aca_…`, org-scoped, shown once) only if ever needed:
   store as `ACA_API_KEY` in the secret store.
Smoke test (read-only): commissioning status shows `ready: true`,
`authMode: mcp_oauth_preferred`, `outboundEnabled: false`; list
workspace via MCP without creating/activating anything.
Revoke: disconnect OAuth grant in ACA / delete token, set
`ACA_ENABLED=false`.

## DataForSEO

Basic login/password only — **no scoped keys**, so caps are the control.
1. Create account ($1 trial; $50 minimum top-up when funding — owner
   decision, prepaid only, **no auto-recharge**).
2. Enable IP whitelist for the server egress IP.
3. Set caps **before the first call**: `DATAFORSEO_DAILY_CAP_USD` and
   `DATAFORSEO_MONTHLY_CAP_USD` (default 0 = all paid calls blocked;
   code enforces both caps against per-call estimates).
4. Store `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` in server secrets.
Estimates (checked 2026-12-22): SERP Live $0.004/first SERP,
Keywords Live $0.09/task. Use the sandbox hostname for tests (free,
same credentials); the Playground bills real money — avoid.
Smoke test: commissioning status `ready: true` only with credentials
**and** both caps > 0; first real call must pass
`authorizeDataForSeoSpend` and be reconciled in the ledger.
Revoke: rotate password in DataForSEO, zero the caps.

## Google Search Console (free, read-only)

1. Create a Google Cloud service account; enable Search Console API.
2. Grant the service-account email **Restricted** access to the
   property in Search Console (never Owner).
3. Scope: `webmasters.readonly` only.
4. Store `GSC_ENABLED=true`, `GSC_PROPERTY`,
   `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_SERVICE_ACCOUNT_PRIVATE_KEY`
   in server secrets.
Quota: Search Analytics 1,200 QPM per site. First-party data only —
not market-wide keyword research.
Smoke test: commissioning status `ready: true`; read one Search
Analytics row for the property; no writes exist in this scope.
Revoke: remove the property grant and delete the service-account key.

## Rotation

Record metadata per credential (provider, stored-at, expires-at,
rotate-by) — never values. `credentialRotationDue` flags expiry.
AltoRank API keys expire in 90 days if that subscription is ever taken.
Still pending independently: rotate the `e2e3b2b` exposed secrets.
