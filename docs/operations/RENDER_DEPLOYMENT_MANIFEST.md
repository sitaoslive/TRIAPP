# Render Native Deployment Manifest & Activation Runbook (Sections 06, 48, 68)

**Blueprint File:** `render.yaml` (validated via `npm run render:validate`)
**Primary Persistence:** Supabase `Trinityai` (`triapp` schema — `60/60` tables & `60/60` RLS policies live-verified)
**n8n Runtime Dependency:** `NONE` (`0` n8n runtime imports, enforced by CI)

## 1. Service Topology

| Service Name | Render Type | Runtime | Build Command | Start Command | Health / Schedule |
|---|---|---|---|---|---|
| `trinity-api` | `web` | Node 22 | `npm ci && npm run build` | `node apps/api/dist/index.js` | `GET /health/live` |
| `trinity-web` | `web` | Node 22 | `npm ci && npm run build --workspace=@triapp/web` | `npm run start --workspace=@triapp/web` | `GET /` |
| `trinity-nexus-worker` | `worker` | Python 3.12 | `pip install -e .` (`services/python-worker`) | `uvicorn triapp_worker.app:app --host 0.0.0.0 --port 8080` | Outbound polling |
| `trinity-scheduler-dispatcher` | `cron` | Node 22 | `npm ci && npm run build --workspace=@triapp/contracts && npm run build --workspace=@triapp/api` | `node apps/api/dist/workers/render-cron-dispatcher.js` | `*/5 * * * *` (UTC) |

## 2. Secret Hygiene (`trinity-core-secrets`)
- All credentials use `sync: false` in `render.yaml` and are entered directly in Render Environment Groups.
- Zero credentials exist in Git or browser/Android bundles.

## 3. Recommended Controlled Activation Order
1. Authorize Render infrastructure budget and connect `sitaoslive/TRIAPP` (`main`).
2. Populate `trinity-core-secrets` in staging first (`autoDeploy: false` prevents accidental unreviewed rollouts).
3. Verify `GET /health/live`, `GET /health/ready`, and `GET /v1/render/readiness`.
4. Run `$0` synthetic probes (`POST /v1/integrity/synthetic-probe`) and confirm `TRINITY_PREPAID_ONLY=true` (`USD $5/day` ceiling).
5. Promote to production only after owner approval and verified rollback bundle (`npm run backup:verify`).
