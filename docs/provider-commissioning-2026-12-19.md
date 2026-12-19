# Provider commissioning — 2026-12-19

Account access does not equal runtime connectivity. The owner opened Contabo, Apify, ElevenLabs, Render and Firebase on 2026-12-19. Contabo acknowledged payment and was still provisioning. The Render workspace had no services. Firebase Android registration succeeded for package `studio.trinityai.tri`, project `trinityapp-591f2` (Spark). Firebase SDK, push delivery and physical device acceptance are not implemented/certified by this registration.

## Safe activation order

1. Wait for Contabo provisioning. Confirm SSH access and harden the VPS before running the existing OmniRoute installer. Expose only the authorized TLS endpoint; keep the management UI private.
2. Provision TRIAPP's authorized backend. Render Blueprint starts paid Starter services: obtain explicit owner approval for the recurring hosting costs first. Do not start a second scheduler on the VPS while the Render scheduler is active.
3. Set server-only environment variables in the selected runtime, not in GitHub or browser code. Copy `.env.example` for a private local development environment; production loads process environment and must inject it explicitly. Render prompts for service-level secrets only on initial Blueprint creation; existing services require manual environment updates. Duplicate API/cron entries must receive the same approved values.
4. Apify: `APIFY_API_TOKEN`. Verify account/actors without running paid actors. ElevenLabs: `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`. Verify subscription and selected voice without synthesis. Render: `RENDER_API_KEY`, `RENDER_WORKFLOW_SERVICE_ID` only after the appropriate workflow service exists. OmniRoute: `OMNIROUTE_BASE_URL`, `OMNIROUTE_API_KEY`, reviewed free model policy. Neokens: existing V2 URL and `NEOKENS_API_KEY`; do not dispatch until tariff and prepaid balance are verified.
5. Firebase: put the Android client configuration downloaded from the project in `apps/android/app/google-services.json` locally. This is NOT an Admin SDK credential. Do not generate or distribute an Admin key until a server FCM sender, scoped device registry and notification approval controls exist. Implement Android Firebase SDK, token rotation, permission handling and authenticated device registration; then prove delivery on a physical device.
6. Run `npm run render:validate`, `npm run commission:verify`, and the repo tests. The commission script checks presence, not authentication or operation. Run live read-only provider checks, then separately approve any metered test. Never label a missing or untested integration as verified.

No provider calls were made or secrets committed as part of this change.
