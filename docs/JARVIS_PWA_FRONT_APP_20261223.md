# Jarvis PWA front app — install from a link, not an APK (2026-12-23)

Dani directive: "send me the link to download the app as an app and not
android app. Make sure check again everything is wired 100% and fully
advanced design."

## What shipped (enhance-only, no new orchestrator)

- `apps/api/src/http/jarvis-pwa.ts` — installable PWA shell, manifest,
  service worker, SVG + 192/512 PNG icons (Design V4 eclipse).
- `apps/api/src/http/server.ts` — serves `/jarvis/`,
  `/jarvis/manifest.webmanifest`, `/jarvis/sw.js`, `/jarvis/icon.svg`,
  `/jarvis/icon-192.png`, `/jarvis/icon-512.png` same-origin, capped
  in-memory rate limit (shell loads even if the shared store is down),
  strict CSP, noindex. Added `/healthz` alias of `/health/live`
  bypassing the shared rate-limit store (fixes the observed
  RATE_LIMIT_STORE_UNAVAILABLE on /healthz).
- `apps/api/test/jarvis-pwa.test.ts` — 4 tests.

## Wiring (all existing routes, cookie session, zero CORS)

Same-origin means the HttpOnly `tri_session` cookie (SameSite=Strict,
8h owner session, auto-refresh 10 min before expiry) just works; no
token is ever stored in JS/localStorage.

- Today: `/health/ready`, `/v1/jarvis/briefing`, `/v1/auth/session`,
  one next step in plain language, quick lanes (store/MAP/studio).
- Money: `/v1/commerce/pnl` (verified settled only) +
  `/v1/jarvis/dashboard` scorecard. Test orders never count.
- Approvals: `/v1/approvals?status=pending`,
  `/v1/approvals/decide` with Idempotency-Key.
- Talk to Muse: `/v1/jarvis/command` (deterministic routing /
  governed intents; advisory conversation mode not auto-enabled).
- Login/logout: `/v1/auth/login`, `/v1/auth/logout`,
  `/v1/workspaces` bootstrap. Every failure surfaces HTTP status +
  exact server code/message; network failures say staging may be
  waking (Render Free spin-down).

Install: `beforeinstallprompt` button + Samsung Chrome
menu → Install app / Add to Home screen fallback instructions.
Service worker caches the shell only — never `/v1/*` or `/health*`.
Bottom nav 64px targets with safe-area insets (Samsung nav bar);
side rail on desktop. Obsidian/ivory, burnt orange hook-only, gold
micro-accent.

## Install link (after staging deploy of this layer)

https://trinity-api-staging.onrender.com/jarvis/

Samsung: open link in Chrome → sign in (type password manually) →
Install app button or ⋮ → Install app. Opens full-screen, updates
itself on reload. `jarvis.trinityai.studio` needs owner DNS (CNAME to
the Render service + custom domain in Render) — not required to use
the app today.

## Honest state

Sandbox-verified (tests + local live smoke). Not live-verified until
staging deploy + Dani installs and signs in on his Samsung (NC-02
physical acceptance now applies to the PWA). Revenue USD 0,
production NO-GO. Push notifications, voice and true 24/7 runtime
remain uncommissioned (Contabo), labeled in-app where relevant.
