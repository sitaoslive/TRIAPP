# TRINITY Revenue Engine + TRINITY QUANT — Architecture (2026-12-20)

Status: sandbox verified only. Live verified 0%. Real revenue USD 0.
Production NO-GO. Quant paper trading only; live disabled by default at
app, worker and infrastructure (`QUANT_LIVE_TRADING_AUTHORIZED=false`).

## Enhance, never duplicate
- Existing `products/orders/entitlements/financial_transactions/
  approval_requests/audit_logs/private_assets/brand_profiles` are extended,
  not replaced. No second ledger: portfolio finance ingests the existing
  verified profit/loss summary. IP layer references `private_assets`.
- Migration `20261222000000_triapp_revenue_quant.sql`: +30 tables
  (119 total), workspace-member RLS on every new table, anon revoked,
  expand-only/reversible. Ephemeral PostgreSQL 19 verified: 29 migrations
  applied, 119/119 RLS, cross-workspace isolation proven for
  `revenue_businesses` and `quant_accounts` (paper default, live false).
- Schema parity: SQLite mirrors (TS + Python) regenerated; indexes 101.

## Modules
- `apps/api/src/modules/revenue-engine/` — business registry (20 types
  P0–P2, 8 brands, supervised default, budget 0, USD 5/day aggregate cap),
  opportunity scoring (evidence-gated), IP/provenance/licenses/derivatives,
  KDP pipeline/preflight/royalties/disclosure/guided package/report import,
  digital product factory, marketplace adapters (honest states), portfolio
  finance, pilot catalogue (10 sample-labeled manifests).
- `apps/api/src/modules/quant/` — modes (paper default), deterministic
  strategies incl. Carm1ne6-methodology reimplementations (upstream audited
  read-only, never executed/copied; see QUANT_CARM1NE6_AUDIT.md), market
  data validation, event-driven backtester (anti-lookahead, costs),
  analytics, SENTINEL risk engine fail-closed, emergency controls, paper
  order intents idempotent, experiment registry, bots honest adapters.

## Env (names only, all optional, none required in production)
ETSY_API_KEY, GUMROAD_ACCESS_TOKEN, PAYHIP_API_KEY, SHOPIFY_STORE_DOMAIN,
SHOPIFY_ACCESS_TOKEN, PRINTFUL_API_KEY, PRINTIFY_API_TOKEN,
ALPACA_PAPER_API_KEY/SECRET, ALPACA_LIVE_API_KEY/SECRET,
MARKET_DATA_API_KEY, QUANT_LIVE_TRADING_AUTHORIZED=false.
Missing credentials => `not_configured` with instructions, never fabricated.

## Owner actions before any live step
Rotate exposed secrets (e2e3b2b) first. Then: KDP account + manual upload,
marketplace credentials, image provider, object storage, Stripe live,
Alpaca paper keys, market data source, Samsung acceptance, staging soak,
explicit GO. Live trading additionally requires certification + explicit
owner authorization; AI can never enable it.
