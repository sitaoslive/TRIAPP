# OmniRoute: dedicated free-only gateway for TRIAPP

Official upstream: https://github.com/cheaper-inference/OmniRoute. OmniRoute is a routing proxy, not an entitlement to unlimited free tokens. Third-party quotas, provider terms, availability, privacy and billing vary. This deployment uses an independent free-only gateway. Do not connect Neokens, any paid subscription, or overage-enabled account to this instance. Disable auto/combos, paid fallbacks and automatic top-ups. Prefer exact provider/model IDs on legitimate zero-overage API plans. Enable no provider whose terms disallow this use.

## Install locally or on a VPS
Prerequisites: Docker Engine + Compose v2 and OpenSSL, supported Linux amd64/arm64. A light text gateway uses 2 GB container memory; choose a VPS with at least 4 GB RAM for OS and Redis overhead. Long coding-agent contexts require a much larger heap and are outside this integration.
From the TRIAPP repo run:
```bash
bash infra/omniroute/install.sh
```
The installer generates persistent server secrets in infra/omniroute/.env (ignored by Git), resolves the official stable OmniRoute image and pins its immutable digest in the private .env before starting OmniRoute and Redis, binds the dashboard only on loopback, requires API authentication, uses named persistent volumes, and does not replace existing secrets. No paid inference is triggered by the installer. The initially attempted version tag was not published. The installer therefore resolves the official stable tag and pins the resulting digest locally; review release notes before any explicit upgrade. Inspect container status and logs before proceeding; no readiness is asserted by installation alone.
On a VPS connect using `ssh -L 20128:127.0.0.1:20128 USER@VPS_IP`, then open http://127.0.0.1:20128 on your computer. Retrieve INITIAL_PASSWORD privately from the gateway .env. Sign in and change the password. Connect approved free-only providers via Dashboard → Providers. Create a dedicated TRIAPP API key in Dashboard → API Keys and copy it once to the backend secret store. The API key is distinct from API_KEY_SECRET and the dashboard password. Review gateway/cloud-provider logging and do not send confidential or private personal data.

## Configure TRIAPP backend
```dotenv
OMNIROUTE_BASE_URL=http://127.0.0.1:20128/v1
OMNIROUTE_API_KEY=
OMNIROUTE_FREE_MODEL_POLICY_JSON=[]
OMNIROUTE_FREE_DAILY_REQUESTS=100
OMNIROUTE_FREE_DAILY_TOKENS=100000
OMNIROUTE_FREE_MAX_IN_FLIGHT=2
```
For a remote Render backend, localhost points to Render, not your VPS. Configure DNS and a TLS reverse proxy using infra/omniroute/Caddyfile (host Caddy, environment OMNIROUTE_PUBLIC_HOST), restrict incoming traffic where practical, expose HTTPS only, and set OMNIROUTE_BASE_URL=https://YOUR_HOST/v1. Never expose the admin dashboard or Redis ports. The service key stays on the backend. For a local smoke check use bash infra/omniroute/verify.sh after setting the key in your shell. It only retrieves the authenticated catalogue.

Catalogue: owner GET /v1/ai-optimizer/omniroute/catalogue?workspaceId=... . Review the returned exact provider/model IDs: modelId, expected responseModelId, family, tier (routine/standard/reasoning), contextWindow, maxOutputTokens, evidence, validUntil (UTC ISO), hardZeroOverage=true, providerTermsReviewed=true. Put reviewed records into OMNIROUTE_FREE_MODEL_POLICY_JSON only after confirming provider-side hard-zero overage, no paid routes, provider privacy/terms and actual availability. Neither auto nor combo aliases are eligible. No model or pricing assertions are seeded. Keep both gateway and upstream limits aligned; application token estimates are not exact upstream accounting.

## Routing and safety
Public text tasks take eligible free routes first; internal texts cannot route through the free pool. Existing owner plan/execute API now accepts maxCostCents=0 (default) and allowPaidFallback=false (default). If explicitly authorized with allowPaidFallback=true and a positive maximum, Neokens may be selected only before dispatch when the free route cannot be admitted. It still requires the existing reviewed tariff, verified wallet, and financial reservation. If the free request fails after submission, no automatic retry or escalation takes place. Global free admission limits are durable, cross-replica, rolling 24-hour requests/tokens, and concurrent held/ambiguous requests. The ledger also prevents replay across free and paid paths. Charge anomalies halt free routing persistently. With no charge evidence, actualCostCents=null, not a fabricated zero. Free lane is a zero-authorized-spend contract based on owner-reviewed provider settings, not proof that the gateway guarantees zero bills. Ambiguous dispatches require operator reconciliation; do not reset the ledger to recover quota. Use owner emergency halt to stop traffic. Public exact-cache remains opt-in. All inference requires explicit external processing authorization.

Apply the new additive Supabase migration before activating the API. No direct client access. Use staging first. Test local authenticated catalogue and unauthenticated rejection, inspect actual provider model identity and zero-overage controls, then separately authorize a bounded synthetic pilot, including provider failure and replay. Backup encrypted gateway volumes offline and verify restores; don't run compose down -v. No infrastructure purchase, live provider setup or production deployment is part of this commit.
