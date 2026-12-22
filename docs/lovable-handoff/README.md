# Lovable Sanitized Handoff Pack — TRIAPP

Status: **docs-only pack, prepared 2026-12-22 from main `23807a6`. Nothing in
this pack has been uploaded to Lovable or anywhere else. The owner must review
this pack before any upload.** Production is NO-GO, verified revenue is USD 0,
live-verified coverage is 0%.

## Purpose

Give a future, owner-approved Lovable session exactly what it needs to build a
**separate frontend client** for TRI — screen spec, design tokens, an API
contract snapshot, synthetic fixtures, and acceptance/exclusion checklists —
without exposing the repository, credentials, or private data.

## What Lovable is / is not (blueprint §17, verified 2026-12-22)

- Lovable's native mobile builder is in **beta** and generates
  **Expo / React Native**, with Android cloud simulators, own-phone testing,
  and Play Store bundle export.
- It does **not** import the existing native Kotlin/Jetpack Compose app
  (`apps/android`, package `studio.trinityai.tri`). Pasting files does not
  reproduce Kotlin or prove working integrations.
- It does **not** support home-screen widgets. The existing Compose widget
  (`TriQuickActionWidget` / `TriWidgetProvider`) stays native unless proven
  feasible and permitted in the chosen stack.
- Lovable Git sync exports to a **newly created repository**, not an existing
  one. Never use Git sync in a way that overwrites TRIAPP `main`. Any
  Lovable-created repo is reviewed by a human and ported into a dedicated
  TRIAPP branch (or kept as a client-only repo) with a pinned API version.
  No automatic merge, no automatic deploy.

## Canonical architecture (non-negotiable)

- **TRIAPP remains the canonical backend**: API (`apps/api`), database,
  workers, auth, approvals, and business logic. A Lovable client is a
  **separate frontend only**.
- No new product database, no second auth system, no duplicate automation.
  If the Lovable stack insists on its own web backend, it must be a stateless
  authenticated proxy over the TRIAPP API — never a second source of truth,
  never a mirror of sensitive data or provider credentials.
- The existing Next.js HQ (`apps/web`) and Compose app (`apps/android`) stay
  intact until a replacement is proven at feature parity and the owner picks
  one eventual production client explicitly.
- Connect only to the authenticated TRIAPP **staging** API. Deny all
  production API access until owner approval. Note: Lovable mobile preview
  builds can share a database even when unpublished — use isolated staging
  data only.
- Use a **test-only, distinct package ID** until signing and update path are
  verified; do not accidentally replace the installed `studio.trinityai.tri`
  app or claim its signing identity.

## Contents of this pack

| File | Contents |
|---|---|
| `SCREEN_SPEC.md` | Screen groups (blueprint §16), core tabs, voice-first rules, honest exists-vs-spec-only inventory |
| `DESIGN_TOKENS.md` / `tokens.json` | Trinity palette + typography, reconciled against actual theme files |
| `API_CONTRACT_SNAPSHOT.md` | Route families actually registered at `23807a6`, auth model, error semantics |
| `SYNTHETIC_FIXTURES.json` | Clearly synthetic example payloads (`"synthetic": true`) |
| `ACCEPTANCE_CHECKLIST.md` | §17/§20 checks before any upload, build, or Play submission |
| `EXCLUSIONS.md` | What must never be included, and the pre-upload scan procedure |

## Safety statement

This pack contains **no credentials, no environment values, no personal or
customer data, no database content, and no repository history**. All example
payloads are synthetic and labeled. If any file in this pack ever appears to
contain a real secret or real record, stop, do not upload, and report it.
