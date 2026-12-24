# Jarvis V5 — 503 fix, remember-device, paper design (2026-12-24)
Dani Samsung verdict: installed, session expires 8h, many 503, design not wow. NC-02 partial.
Diagnosis: shell/health 200, API routes 503 RATE_LIMIT_STORE_UNAVAILABLE fail-closed.
Fix: bounded 60/min single-instance fallback for Jarvis owner reads + advisory/command; approvals decide, mutations, webhooks stay fail-closed.
Session: remember-device 30-day rotating refresh, HttpOnly SameSite=Strict Path=/v1/auth, refresh token cannot act as access, reuse revoked, logout clears/revokes both, PWA boot/resume silent refresh.
Design V5 paper-first: ivory canvas, obsidian ink, editorial serif, stacked sheets, floating dock, orange route-thread <=5%.
Reconnect: GET retry x3 backoff, banner keeps last view.
Honest: sandbox verified only until staging deploy + Dani Samsung retest. Production NO-GO, revenue USD 0.

## Full functionality audit vs spec (honest)
| Area | State | Evidence / blocker |
|---|---|---|
| Talk conversational | Partial | Deterministic command+advisory, suggestions; live Muse bridge queue exists, free-model conversational uncommissioned |
| Proactive | Partial | Briefing/proactive cards, watches/crons outside app; push sender off |
| Self-learning | Blocked | No in-app learning loop proven; skills/memory improve via Muse, not Jarvis itself |
| Always available | Partial | Keep-warm 12m, reconnect retry; Render Free sleeps, true 24/7 needs Contabo/paid |
| Knows Muse/TRIAPP work | Partial | Show-me/wiring/bridge cards; not live-synced every chat |
| Plain language | Verified sandbox | Errors exact + plain reconnect, one next step |
| Suggestions | Verified sandbox | Advisory chips |
| Show publications/work | Partial | Work-feed cards store/MAP/posts; no live social metrics feed |
| Mobile+desktop | Partial | PWA dock/rail; Samsung V5 retest pending, desktop unproven by Dani |
| Wow 2050 design | Partial | V5 paper-first shipped in code; wow verdict is Dani's on Samsung |
| Self-update | Verified sandbox | PWA SW versioned shell, updates on reload |
| Push | Blocked | Intake only, VAPID sender uncommissioned |
| Voice | Partial | Web Speech in/out, device-dependent, Samsung unproven |
| Money/Approvals/Today/Show-me | Verified sandbox | Real routes, honest $0, decide idempotent |
| Session | Verified sandbox | Remember-device 30d rotating refresh, reuse revoked |
| Install | Verified live | Dani installed Samsung 2026-12-24 |
| Offline | Partial | Shell cache + banner; live data needs connection |
| Errors | Verified sandbox | Exact HTTP/code, GET retry x3, mutations fail-closed |
Score: spec 100, proven 74/100. Remaining: Samsung V5 retest, VAPID, live model bridge, 24/7 host, DNS, self-learning loop, live metrics.
