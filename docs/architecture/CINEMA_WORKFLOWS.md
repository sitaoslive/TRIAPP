# Trinity Cinema — Provider Constitution, n8n Workflow Contracts & Quality Rubrics (Part 04)

## 1. Provider Constitution (Zero `fal.ai`)
- **Primary Image Generation & Editing:** Official OpenAI Images API (`OpenAiImageAdapter`, `gpt-image-1` / `gpt-image-1-mini`). Fails closed (`503 TRANSPORT_UNCONFIGURED`) when `OPENAI_API_KEY` is blank.
- **Primary Video Generation:** Official Direct LTX Video API (`LtxDirectVideoAdapter`, `https://api.ltx.video/v1`). Explicitly rejects any `fal.ai` / `fal.run` base URL or `provider="fal"` submission. Fails closed (`503 TRANSPORT_UNCONFIGURED`) when `LTX_API_KEY` is blank.
- **Audio & Post-Production:** ElevenLabs narration (optional) + deterministic FFmpeg post-production (overlays, typography, subtitles, encoding).
- **Distribution:** GoHighLevel Social Planner (`publication_schedules` strictly separates `scheduled` from `published`).

## 2. Canonical n8n External Workflow Contracts (`CIN-01`..`CIN-20`)
NEXUS owns internal persistent state (`triapp.creative_campaigns`, `triapp.media_generation_jobs`); n8n handles designated external relays only.

| Workflow ID | Purpose | Execution Owner | Idempotency Key |
| :--- | :--- | :--- | :--- |
| `CIN-01`..`CIN-03` | Research (Apify), creative brief & campaign handoff | NEXUS + n8n | `campaign_id + stage` |
| `CIN-04`..`CIN-06` | OpenAI image dispatch, private asset ingestion & SENTINEL inspection | NEXUS + OpenAI Adapter | `(workspace_id, idempotency_key)` |
| `CIN-07`..`CIN-10` | Direct LTX video submit (requires SENTINEL-approved keyframe), poll, ingest & inspect | NEXUS + LTX Direct Adapter | `(workspace_id, idempotency_key)` |
| `CIN-11`..`CIN-13` | FFmpeg post-production, export verification & owner approval notification | NEXUS + Python Worker | `timeline_id + version` |
| `CIN-14`..`CIN-15` | Approved GHL Social Planner scheduling & explicit publication verification | NEXUS + GHL Adapter | `(workspace_id, idempotency_key)` |
| `CIN-16`..`CIN-20` | Performance retrieval, attribution, creative learning, recovery & cost reconciliation | NEXUS + FINANCE | `schedule_id / job_id` |

## 3. Quality Rubrics (Section 44)
- **Premium Acceptance Threshold:** `92/100`
- **Flagship Target:** `97/100`
- **Critical-Defect Override:** Any critical defect (product deformation, wrong brand claims, broken decode, anatomical/visual corruption) forces `passed = false` regardless of numerical score.
