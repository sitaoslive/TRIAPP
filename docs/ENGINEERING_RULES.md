# Engineering Rules — TRINITY REBIRTH

## 1. Code Quality & Correctness

- **Strict TypeScript:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, and `noFallthroughCasesInSwitch` must remain enabled. Never use `any` or `@ts-ignore` to silence type errors.
- **No Placeholders or Fake Integrations:**
  - Never return hardcoded `{ ok: true }` for an unimplemented integration.
  - Never catch and swallow errors silently.
  - Never add empty stub directories or dead files.
- **Input & Config Validation:** Every external boundary (environment variables, HTTP inputs, database rows, event payloads) must be validated with Zod schemas from `@triapp/contracts`.

## 2. Security Rules

- **Fail-Closed Defaults:** Missing credentials, disabled feature flags, unknown provider costs, or missing workspace membership must reject the request with an explicit `AppError`.
- **Constant-Time Secret Comparison:** Always use `crypto.timingSafeEqual` for token/HMAC verification.
- **Zero Secret Leakage:** Never log raw headers (`Authorization`, `Cookie`), database connection strings, or API keys. Error responses returned to clients must never include stack traces or internal SQL details.
- **Parameterized Queries Only:** Never interpolate user input into SQL strings.

## 3. Testing Standards

- Every module must ship with real automated tests covering:
  - Happy path behavior
  - Boundary and invalid input rejection
  - Security / authorization / fail-closed denial paths
  - Idempotency and concurrency/conflict invariants where applicable
- HTTP endpoints must be tested against a real listening `http.Server` bound to an ephemeral port (`127.0.0.1:0`).

## 4. Review & Commit Protocol

1. Run `npm run typecheck`, `npm run test`, and `npm run build`.
2. Inspect `git status` and `git diff --stat`.
3. Update `docs/IMPLEMENTATION_LEDGER.md` with exact commands, test counts, and commit intent.
4. Commit only verified, cohesive changes.
