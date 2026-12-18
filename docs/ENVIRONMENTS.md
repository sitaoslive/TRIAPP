# Isolated Environments — TRINITY REBIRTH

## 1. Environment Topology

| Environment | Purpose | Database | External Providers | Spend Cap |
| :--- | :--- | :--- | :--- | :--- |
| `test` | Automated CI & local Vitest runs | Isolated in-memory `node:sqlite` (or dedicated test `DATABASE_URL`) | Strictly disabled (fail-closed) | `$0.00` |
| `local` | Developer workstation runtime | Local PostgreSQL or isolated dev DB (`DATABASE_URL`) | Disabled by default (`TRINITY_PREPAID_ONLY=true`) | `$0.00` |
| `staging` | Pre-production integration verification | Dedicated isolated Supabase/Postgres staging project | Only explicitly commissioned sandbox/prepaid accounts | Explicit owner cap |
| `production` | Live operations | Dedicated production database (never shared with dev/test) | Only explicitly commissioned & verified accounts | Explicit owner cap |

## 2. Isolation Rules

- Never point `local` or `test` at production Supabase, Stripe, GHL, or n8n credentials.
- `.env` and `.env.local` are gitignored; only `.env.example` (with blank secrets and fail-closed defaults) is tracked in Git.
- Missing required variables in `production` or `staging` cause immediate process exit with a structured validation error.
