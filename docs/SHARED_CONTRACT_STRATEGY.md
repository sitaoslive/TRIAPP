# Shared Contract Strategy — TRINITY REBIRTH

## 1. Single Source of Truth

All cross-boundary data shapes (HTTP request/response envelopes, structured errors, authentication principals, workspace roles, financial ledger records, event envelopes, NEXUS jobs, and Hermes dispatch payloads) are defined once in `@triapp/contracts` (`packages/contracts/`).

## 2. Schema-First Rules

1. **Runtime + Compile-Time Parity:** Every contract is defined as a `zod` schema first, and its TypeScript type is derived via `z.infer<typeof Schema>`. Never maintain hand-duplicated interfaces that can drift from runtime validation.
2. **Strict Parsing at Boundaries:** External inputs use `.strict()` object schemas where appropriate so unexpected fields are rejected rather than silently stripped or forwarded.
3. **Versioned Envelopes:** Event envelopes (`schemaVersion: 1`) and API error envelopes follow stable, additive versioning. Breaking changes require a new schema version and explicit migration path.
4. **Zero Internal Leaks:** Public error contracts expose only `{ error: { code, message, requestId, details? } }`. Internal causes, SQL errors, and stack traces never enter the shared contract.
