# TRINITY REBIRTH — Production Deployment & Rollback Runbook

**Canonical Repository:** `https://github.com/sitaoslive/TRIAPP` (`main`)
**Cloud Execution Plane:** Render (`render.yaml`, zero `n8n` runtime dependencies)
**Authoritative Operational Database:** Supabase `Trinityai` (`fboljvcgbtoijbfbojjs`, schema `triapp`, `64/64` tables & `64/64` RLS policies, `0` `anon` table grants, `7` owner-authorized workspaces pre-commissioned)

## 1. Pre-Deployment Verification (Local / CI)

Run all mandatory gates before triggering any Render deployment:

```bash
npm run render:validate
npm run lint:guards
npm run integrity:audit
npm run build
npm run typecheck
npm run test
npm run deploy:preflight
npm run backup:verify
```

## 2. Render Blueprint Provisioning (`OWNER_ACTION_REQUIRED`)

1. Open the authorized Render Dashboard → **New** → **Blueprint**.
2. Connect repository `sitaoslive/TRIAPP` on branch `main` (Render reads `render.yaml`).
3. Populate the required secrets on each service as declared in `render.yaml` (`sync: false` is service-scoped; never commit values to Git):
   - **Core Required (Minimum Boot):** `DATABASE_URL` (Supabase pooler URI), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `TRINITY_AUTH_TOKEN_SECRET` (≥32 random chars).
   - **AI Optimizer (Prepaid USD $5/day global ceiling):** `OMNIROUTE_BASE_URL`, `OMNIROUTE_API_KEY`, `NEOKENS_BASE_URL`, `NEOKENS_API_KEY`, `OPENAI_API_KEY`, `LTX_API_KEY`, `ELEVENLABS_API_KEY`.
   - **Commercial & Payments:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `GHL_API_KEY`, `GHL_LOCATION_ID`, `APIFY_API_TOKEN`.
   - **Web Console (`trinity-web`):** `NEXT_PUBLIC_TRIAPP_API_URL` = public HTTPS URL of `trinity-api`.
4. Note: `autoDeployTrigger: "off"` is enforced on all production services so deployments only happen on explicit owner trigger.

## 3. Post-Deploy Live Smoke Verification

1. `GET https://<trinity-api>/health/live` → `200 OK`
2. `GET https://<trinity-api>/health/ready` → `200 OK` (`database.status = "up"`)
3. `GET https://<trinity-api>/v1/integrity/capabilities?workspaceId=ws-personal-hq` (with owner Bearer token) → verifies live capability lifecycle registry.
4. `GET https://<trinity-api>/v1/schedules/catalog` → verifies all 21 `America/Bogota` schedules.

## 4. First Profitable Commercial Journey Commissioning (Sandbox First)

1. Configure Stripe **Test Mode** keys (`sk_test_...`, `whsec_...`) in the API service secret settings.
2. Point Stripe Test Webhook to `POST https://<trinity-api>/v1/commerce/webhooks/stripe` (`checkout.session.completed`, `charge.refunded`, `charge.dispute.created`).
3. Verify a sandbox checkout for `Trinity To Start` (`ws-trinity-to-start`), confirm entitlement grant, verify refund revocation, and confirm P&L reconciliation (`GET /v1/commerce/pnl?workspaceId=ws-trinity-to-start`).
4. Only after sandbox verification succeeds, switch to live Stripe keys under explicit owner authorization.

## 5. Rollback Procedure

1. **Application Rollback (Render):** In Render Dashboard → service (`trinity-api`, `trinity-web`, `trinity-nexus-worker`) → **Events** → **Rollback to previous deploy**.
2. **Emergency Paid Execution Halt:** Invoke `POST /v1/emergency-controls` with `scopeType: "global_paid_execution", halted: true` (or `POST /v1/skill-factory/emergency/pause` per workspace).
3. **Repository Disaster Recovery:** Restore from any verified offline bundle in `TRIAPP-backups/` after verifying its `.sha256` checksum:
   ```bash
   git clone triapp-<timestamp>-<sha>.bundle triapp-restored
   ```

### Production commissioning gate

Pull-request CI is credential-free and executes positive and negative commissioning-verifier fixtures.
The separately dispatched `production-commissioning.yml` workflow runs only on main and only in
the `production-commissioning` GitHub environment. Before enabling it, the owner must restrict that
environment to main, require owner approval where supported, and configure the 25 required settings
and explicit prepaid ceiling variables there. Do not duplicate production secrets into pull-request CI.
A successful verifier reports configuration presence only, not external authentication or live readiness.
No deployment is triggered by this workflow. Actual provider readback, device acceptance and owner
deployment authorization remain separate release gates.
