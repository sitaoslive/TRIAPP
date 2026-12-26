# Trinity Cinema — Provider Constitution, n8n Workflow Contracts & Quality Rubrics (Part 04)

## 1. Provider Constitution (Zero `fal.ai`)
- **Optional hosted image generation & editing:** Official OpenAI Images API (`OpenAiImageAdapter`, `gpt-image-1` / `gpt-image-1-mini`). Fails closed (`503 TRANSPORT_UNCONFIGURED`) when `OPENAI_API_KEY` is blank.
- **Optional hosted video generation:** Official Direct LTX Video API (`LtxDirectVideoAdapter`, `https://api.ltx.io/v2`). Explicitly rejects any `fal.ai` / `fal.run` base URL or `provider="fal"` submission. Fails closed (`503 TRANSPORT_UNCONFIGURED`) when `LTX_API_KEY` is blank.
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

## 4. Reference-first local cinema increment (2026-12-25)

The canonical CinemaService now validates campaign and scene workspace ownership, binds idempotency to request parameters, and records the approved image asset ID, registered SHA-256, version and latest inspection ID in the durable job event. A newer failed inspection blocks new animation requests. The governing approval binds the image and motion prompt; the worker must recheck current inspection, checksum, authorization and financial reservation immediately before inference.

The CreativeStudioPipeline requires independently approved actual still bytes before it submits image-to-video (never a text-only substitute). Its injected provider interface can use the local adapter `ComfyUiCreativeAdapter`. An operator must commission one immutable, API-format graph per exact model/aspect/duration, with a SHA-256 over JSON.stringify(graph), prompt binding, approved LoadImage binding for image-conditioned animation, and unique output node. The adapter uses the authenticated ComfyUI endpoint through existing outbound security controls, uploads the reference PNG with a digest-derived filename, submits the pinned graph and retrieves bytes through native history/view APIs. It rejects unreviewed graphs, missing or mismatched reference bytes, unexpected outputs and oversized downloads. No automatic paid-provider fallback. Unknown provider costs remain unknown; GPU infrastructure costs are separate.

The hosted LTX adapter uses the V2 endpoints and sends actual image bytes with verified checksum as an inline image URI. Hosted generation remains optional and requires authorized spend. Provider behavior is verified by synthetic HTTP contract tests only, not by a live LTX account.

### Production commissioning gates still open
- Choose and license exact image and video weights (e.g. commercially authorized FLUX/Qwen image and LTX or Wan video variants); inspect available GPU/VRAM/disk and measure inference on the actual Contabo deployment. CPU-only routing is not a GPU.
- Keep OmniRoute as reasoning/model routing; expose the media GPU worker through an authenticated private HTTPS gateway. Do not expose ComfyUI publicly, put tokens in Git, or assume open weights/hosted quotas mean zero operational cost.
- Wire the canonical job consumer to provider selection, durable submission/poll/ambiguous-outcome reconciliation, byte custody, independent quality assessment, financial authorization and owner notifications. The local adapter is injectable, not commissioned in the application composition root or exposed as a live public provider. Image polling timeouts require reconciliation rather than blind retry. The studio's metadata store does not itself provide durable image-byte custody or a review-resume workflow.
- Finish real reference-aware multi-shot storyboards, identity/product locks, approved labels/vector typography, FFmpeg timeline compositing, original/licensed audio, visual and temporal review, scene-level revision, aspect-specific exports and GHL publication/analytics. Existing services must be reused.
- Establish owner-approved golden assets for each brand: premium portrait with expressive light, product repositioning split-screen, liquid macro and surreal social-boundary/miniature scenes. Evaluate actual decoded output for realism, readable copy, physical plausibility, continuity, brand fidelity, rights and platform-safe crops; calibrate independent critics against the golden set. Never equate fixture scores or a file signature with cinematic quality. Reject any critical defect and retain provenance. No real campaign publication until approved.
