# Security Policy — TRINITY REBIRTH (`TRIAPP`)

## Core Security Invariants

1. **Fail-Closed by Default:** Unauthenticated requests, unauthorized workspace scopes, unverified webhooks, and uncommissioned provider transports must fail closed.
2. **Zero Hardcoded Credentials:** Secrets are injected via environment variables only and never committed to Git. Automated static scanning (`npm run lint:guards`) blocks commits containing credentials.
3. **Multi-Tenant Workspace Isolation:** Every database table in the isolated `triapp` schema enforces Row-Level Security (RLS), blocks `anon` access, and enforces `owner_private` memory isolation.
4. **Prepaid-Only Financial Protection:** Variable provider spend is hard-capped at USD \$5/day (500 cents) with atomic budget reservations and concurrency protection.
5. **Owner Emergency Controls:** Global paid execution, external communications, autonomous missions, and per-workspace scopes can be halted immediately via `emergency_controls` (HTTP `423`).

## Reporting Security Issues

Report suspected vulnerabilities or credential exposures directly to the project owner (Daniela Wild) and immediately activate the relevant emergency halt scope before rotating affected credentials.
