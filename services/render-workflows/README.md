# TRIAPP Render Workflows

Standalone Render SDK 1.x service. Deploy only this directory to Render, not the paid web/worker/cron blueprint. The Contabo backend remains canonical.

- Runtime: Python 3.11+.
- Root directory: services/render-workflows.
- Build: pip install -r requirements.txt
- Start: python main.py
- Auto-deploy: off until reviewed.
- Compute: flex, bounded timeouts and retry.
- Run triapp_runtime_probe with [] to verify registration and compute. No API or AI provider calls.
- triapp_backend_readiness probes actual Contabo HTTPS /health/live and /health/ready; configure TRIAPP_BACKEND_ORIGIN first.
- triapp_dispatch currently accepts only system.diagnostic.ping, with IDs and no artifact contents. It is disabled by default. Enable only after defining the approved workspace and scoped backend credential privately: TRIAPP_RENDER_DIAGNOSTIC_DISPATCH=true, TRIAPP_RENDER_WORKSPACE_ID, TRIAPP_RENDER_NEXUS_TOKEN. It submits through the existing NEXUS queue's idempotency mechanism; submitted does not mean executed.

Render keeps input and output state for debugging; never send prompts, private artifacts, financial details or credentials in task arguments. Keep credential values in Render's environment settings. The existing generic RenderWorkflowsAdapter endpoint needs migration to POST /v1/task-runs before broader dispatch; this service does not claim the rest of the agent flows are wired.

Tests: python -m unittest -v. Local end-to-end: render workflows dev -- python main.py, then from another terminal render workflows tasks list --local and render workflows start triapp_runtime_probe --local --input='[]'. The SDK unit tests do not substitute for the actual local CLI or production run.
