# AGENTS.md — TRINITY REBIRTH Project Constitution

This file is the authoritative operational constitution for all human engineers and AI agents working on **TRINITY REBIRTH** (`sitaoslive/TRIAPP`).

## 1. Non-Negotiable Engineering Invariants

1. **Zero-Fake Policy:** Never create empty feature modules, stubbed/fake integrations, placeholder production functions, or simulated success responses. If an external service is not configured or authorized, fail closed with a structured error.
2. **Fail-Closed by Default:**
   - Authentication, authorization, workspace isolation, and financial spend controls must default to deny.
   - Paid external actions are blocked unless `TRINITY_PREPAID_ONLY=true`, explicit budget policies exist, and an atomic budget reservation succeeds.
3. **Preserve Existing Infrastructure:** Never overwrite, mutate, or delete existing external resources (Supabase, Cloudflare, GitHub repos, GHL, n8n, Vercel, Render, Stripe, Firebase, Android artifacts, or sibling directories such as `trinity-hq`) without explicit owner authorization.
4. **No Unapproved Spend or Production Changes:** Never provision paid services, trigger billable API calls, or alter production infrastructure without explicit written authorization.
5. **Secret Hygiene:** Never commit, log, or echo secret values, tokens, service-role keys, or private credentials. All loggers must redact sensitive keys automatically.
6. **Evidence-First Verification:** No task or work package is complete until real automated tests pass, diffs are reviewed, and evidence is recorded in `docs/IMPLEMENTATION_LEDGER.md`.
7. **Minimalism & Strict Typing:** Keep runtime dependencies minimal and audited (`docs/DEPENDENCY_POLICY.md`). All TypeScript code must compile with `strict: true`, `noUncheckedIndexedAccess: true`, and `exactOptionalPropertyTypes: true`.

## 2. Repository Layout

- `packages/contracts/` — Canonical Zod schemas and domain types shared across services and boundaries.
- `apps/api/` — Core backend service (validated config, structured errors, logging, database layer, HTTP server, domain modules).
- `supabase/migrations/` — Authoritative PostgreSQL / Supabase SQL migrations with RLS and integrity constraints.
- `scripts/` — Operational scripts (including independent Git bundle backup and verification).
- `docs/` — Architecture, threat model, RTM, capability registry, infrastructure inventory, engineering rules, and implementation ledger.
- `.github/workflows/` — Mandatory CI gates.

## 3. Mandatory Verification Before Every Commit

1. `npm run typecheck` — zero TypeScript errors across all workspaces.
2. `npm run test` — all unit and integration tests pass with zero skipped security/contract tests.
3. `npm run build` — clean production build across all workspaces.
4. `git diff` review — verify no secrets, no placeholder logic, no untracked junk.
5. Update `docs/IMPLEMENTATION_LEDGER.md` and `docs/REQUIREMENTS_TRACEABILITY_MATRIX.md` with exact evidence.

## 4. Commit Hygiene

- Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`, `security:`).
- Every commit must leave `main` green and deployable.
- Run `npm run backup:verify` periodically and after milestone commits to maintain independent offline Git bundle backups.
