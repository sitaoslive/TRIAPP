# Render minimal staging — cost table, architecture, owner steps

Status 2026-12-22: blueprint fixed in repo, **nothing deployed, nothing
applied, no payment made**. Production NO-GO, revenue USD 0, live-verified 0%.

## Architecture (authoritative)

- **Contabo = primary runtime** (API/worker/scheduler in production).
- **Render = workflows/staging only.** Alpha Render workspace is primary,
  Daniela Render workspace is backup. One scheduler authority; duplicate
  execution prevented by leases/idempotency in NEXUS.
- The old blueprint created 4 paid Starter services (api/web/worker/cron),
  contradicting the above. The fixed `render.yaml` creates exactly **one**
  service. Web console, worker and cron return only through later
  owner-approved layers — never by blueprint drift (validator enforces it).

## What the blueprint creates

| Service | Type | Plan | Health check | Purpose |
|---|---|---|---|---|
| `trinity-api-staging` | web (node) | **free** | `/health/live` | API health + commissioning verification against owner-stored staging secrets |

- `autoDeploy: false` — merging to GitHub deploys nothing; owner applies
  the blueprint manually and deploys manually.
- No staging database yet (Supabase free-limit decision parked; never use
  a real/production project, delete nothing). Service-level
  `NODE_ENV=development` lets the API boot without `DATABASE_URL`;
  `/health/live` answers 200, `/health/ready` honestly reports degraded
  (503) until a staging DB exists. Then set `DATABASE_URL` (staging only)
  and flip `NODE_ENV` to `staging`.
- `NEXT_PUBLIC_TRIAPP_API_URL` is **absent on purpose**: no web service in
  this blueprint, so Render will not prompt for it. When the web console
  is added later, add it `sync: false` and set it to this API's public URL.
- Free-plan limits to expect (verify in dashboard): spins down when idle
  (slow first request), no persistent disk, limited hours/bandwidth.
  Fine for health/commissioning checks; not a production runtime.

## Env protection — stored values cannot be overwritten

- Every `trinity-core-secrets` entry in `render.yaml` is **names-only
  `sync: false`** (sole literal: `APP_VERSION`, a version pin). Per
  Render's blueprint semantics, `sync: false` prompts on first creation
  and **preserves the existing value on every later sync** — the Stripe
  TEST key, GHL staging keys, self-generated secrets, safety config
  (live-off / prepaid-only / 500c ceiling) and owner email already stored
  in the group stay exactly as stored. No values exist in this repo.
- Service-level literals are only `NODE_ENV=development`, `HOST=0.0.0.0`,
  `LOG_LEVEL=info` (non-secret staging config). `PORT` is injected by
  Render; do not set it manually.
- If the review screen ever shows a stored secret being changed/cleared,
  **stop and cancel** — that is not this blueprint's intended behavior.

## Cost table (owner must re-verify prices in dashboard before Apply)

| Item | Plan | Price | Notes |
|---|---|---|---|
| `trinity-api-staging` web service | free | USD 0/month as documented for Render free web services | Verify "Free" is shown for this service on the review screen; if it shows any paid plan, stop |
| Web console / worker / cron | — | USD 0 | Not in blueprint; previously 3 extra Starter services |
| Env group `trinity-core-secrets` | — | USD 0 | Already created by owner; values preserved |
| Database | — | USD 0 | None created; Supabase staging decision parked |
| **Total if applied as-is** | | **USD 0/month expected** | Any non-zero total on review screen = stop, do not Apply |

Exact current Render pricing is **unknown from this repo** and can change;
the dashboard review screen total is the authority. Starter was previously
shown for all 4 services — that is what this fix removes.

## Guided owner steps (simple, exact; stop before Apply)

1. Open Render Dashboard → **Blueprints** → the TRIAPP blueprint (or
   **New → Blueprint** → select `sitaoslive/TRIAPP`, branch `main`) —
   only after this change is merged to `main`.
2. On the review screen check, in order:
   - Exactly **one** service: `trinity-api-staging`, plan **Free**.
   - Env group `trinity-core-secrets` listed as update/associate, with
     **no stored value shown as changed or cleared**. If prompted for
     `sync: false` values you already stored, leave them as-is/blank per
     dashboard guidance — never paste values anywhere except Render.
   - No prompt for `NEXT_PUBLIC_TRIAPP_API_URL` (if it appears, stop:
     old blueprint is being read).
   - **Total price USD 0**. Anything else: stop, screenshot, ask Muse.
3. **STOP before Apply** and send Muse a screenshot of the review screen
   (no secret values visible) for a final check.
4. Only after that check: Apply → open the service → **Manual Deploy →
   Deploy latest commit** (autoDeploy is off) → wait for build.
5. Open `https://<service-url>/health/live` — expect `status: ok`.
   `/health/ready` showing degraded is expected until staging DB exists.
6. Send Muse the service URL (URL only, never secrets) so webhook/CORS
   values and commissioning verification can be guided next.

## What this does not do

No deployment by Muse, no payment, no publication, no outbound, no live
trading, no production database, no Supabase change. Commissioning stays
fail-closed until staging DB + provider verification pass; production GO
remains a separate explicit owner decision.
