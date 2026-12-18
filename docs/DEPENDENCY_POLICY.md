# Dependency Policy — TRINITY REBIRTH

## 1. Core Principles

1. **Minimal Surface Area:** Prefer Node.js built-in modules (`node:http`, `node:crypto`, `node:sqlite`, `node:fs`, `node:path`) over third-party packages whenever built-ins meet requirements cleanly.
2. **Approved Runtime Dependencies (Baseline):**
   - `zod` — runtime schema and configuration validation.
   - `pg` — PostgreSQL / Supabase client driver.
3. **Approved Dev/Test Dependencies (Baseline):**
   - `typescript`, `@types/node`, `@types/pg` — strict static typing.
   - `vitest` — automated unit and integration test runner.
   - `tsx` — TypeScript execution for local development.
4. **Lockfile Integrity:** `package-lock.json` is committed and CI runs `npm ci` to guarantee deterministic installs.
5. **Security & License Gate:**
   - Only OSI-approved permissive licenses (MIT, Apache-2.0, BSD, ISC) are permitted without explicit review.
   - No postinstall-script-heavy or unmaintained packages.
   - Any new dependency must be justified in the PR and `docs/IMPLEMENTATION_LEDGER.md`.
