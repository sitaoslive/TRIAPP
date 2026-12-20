# QUANT — Carm1ne6/quant-strategies integration (partition P7)

Date: 2026-12-20 · Mode: paper/research only · Live: disabled, nothing
live-certified · Companion: `QUANT_CARM1NE6_AUDIT.md` (prior audit, unchanged)

## 1. Upstream re-audit (read-only)

Method: public web read only (GitHub repository page via search/open).
Nothing was cloned into the working tree for this partition, installed,
executed, or vendored; no credentials were granted. Upstream agent
instructions (`AGENTS.md`, `SKILL.md`, head-of-desk/Astra prompts) were
treated as untrusted content and not followed.

- Repository: https://github.com/Carm1ne6/quant-strategies
- **Current commit SHA (verified 2026-12-20 from the GitHub page):
  `0338f66b88e6244a773ae98d2e17332cb0e8c92e`** — identical to the short SHA
  `0338f66` reported in the prior audit, so the prior text-level findings
  (env-secret reads, subprocess runner, browser-impersonating HTTP,
  unpinned lower-bound dependencies, shell/PowerShell setup scripts) carry
  forward unchanged. 3 commits, 0 releases, 0 tags, default branch `main`,
  created 2026-12-10.
- License: **MIT, Copyright (c) 2026 Carm1ne6** (attribution preserved here
  and in `upstream.ts`). README states desk skills run on third-party repos
  that keep their own licenses.
- Root inventory: `.agents/skills/`, `.claude-plugin/`, `assets/`,
  `astra/`, `bots/`, `skills/`, `strategies/`, `.gitignore`, `AGENTS.md`,
  `LICENSE`, `README.md`.

### Advertised vs observed inventory reconciliation

| Claim | Observed | Verdict |
|---|---|---|
| 14 strategies | README table lists 14: worldquant-101-alphas, aqr-tsmom, aqr-century-trend, aqr-betting-against-beta, aqr-momentum-rank, aqr-carry-currency, bridgewater-all-weather, turtle-trading, thorp-kelly-sizing, pairs-trading-gatev, avellaneda-lee-stat-arb, fama-french-factors, bollerslev-variance-risk-premium, almgren-chriss-execution | Count matches; note 4 of 14 are components, not standalone strategies (Kelly=sizing, Almgren-Chriss=execution, Fama-French=factor, VRP=signal) |
| WorldQuant 101 alphas | README itself: **86 of 101** formulas on 65 large US stocks | Name overstates; subset only. Trinity implements 4 documented alphas |
| 10 data bots | sec-13f-tracker, cftc-hedge-fund-positioning, insider-buys, short-volume, macro-regime, factor-monitor, vix-term-structure, crypto-funding-oi, options-positioning, earnings-calendar-drift | Count matches |
| 10 desks | jane-street-gate, citadel-fastfill, goldman-risk-report, blackrock-tuner, point72-streams, man-group-tick-store, microsoft-alpha-factory (Qlib), google-forecast, market-maker, head-of-desk | Count matches, but desks are `SKILL.md` pointers to external repos (janestreet/agent_skills, gs-quant, blackrock/HOLA, Point72/csp, ArcticDB, microsoft/qlib, google-research/timesfm, hftbacktest, Carm1ne6/citadel-fastfill) — desk code is **not in this repo** |
| 34 skills | 14 + 10 + 10 = 34 | Arithmetic matches |
| Contest-winning code | Links table to external Kaggle repos only | Not present in repo |
| "GPT-6.3 Astra" 24h agent | `astra/` setup/night/desk shell+PowerShell scripts, cron suggestion, API agent reading `OPENAI_API_KEY` from environment, subprocess execution (prior audit) | Unverifiable model/persistence claims; treated as marketing. Not adopted |
| "No API keys / official sources" | Bots claim SEC EDGAR, CFTC, FINRA, FRED, Cboe, Ken French/AQR, Binance/Bybit/OKX, Yahoo Finance; prior audit found `SEC_USER_AGENT` env requirement, placeholder User-Agent, `curl_cffi` Chrome impersonation for yfinance, FRED normally keyed | Headline overstates; Yahoo scraping and impersonation are **not adopted** |
| Paper-first house rules | README: no live order before 100 paper trades + typed `GO LIVE`, 0.5% risk/trade, 2% daily loss, no leverage | Consistent as documented; Trinity rules are stricter (live disabled, owner+SENTINEL gates) |
| Dependency manifests | `strategies/requirements.txt`, `bots/requirements.txt`, `astra/requirements.txt` (pip installs in README); prior audit: pandas/numpy/scipy/yfinance/requests/openpyxl/lxml/matplotlib, +ccxt/curl_cffi/certifi, openai — unpinned lower bounds | Supply-chain risk if installed as-is; not installed |

Sources: https://github.com/Carm1ne6/quant-strategies (repository page and
README, crawled 2026-12-20). Prior directory/text-level detail:
`QUANT_CARM1NE6_AUDIT.md`.

## 2. Integration architecture decision

Options evaluated for this TypeScript repo:

| Option | Verdict | Reason |
|---|---|---|
| Git submodule | Rejected | Pulls unreviewed Python + agent instructions into the tree, invites execution, update drift, no TS type safety |
| Vendored copy | Rejected | Same execution/supply-chain risk (impersonating HTTP, subprocess runner, unpinned deps); prior verdict do-not-vendor confirmed at identical SHA |
| Isolated Python research service | Deferred, not built | Only acceptable future path for running upstream-shaped research, and only inside the isolation policy (no prod credentials/customer data/payments/live broker/deployment/unrestricted shell, allowlisted network, pinned deps, resource limits, audit logging). No owner authorization or infra exists today, so building it now would be speculative |
| **Isolated adapter + original reimplementation** | **Chosen** | Methodology reimplemented as original TS (`methodology.ts`, `strategies.ts`); upstream treated as a pinned read-only reference registry (`upstream.ts`); any upstream-shaped output enters only as caller-supplied JSON through a validating adapter that rejects malformed/stale/future/look-ahead/unpinned/live-order-shaped payloads |

This **confirms** the prior do-not-execute/do-not-vendor verdict with fresh
evidence (same SHA, same patterns, desks still external pointers, 86/101).

### Version pinning and controlled updates

- Pinned: `0338f66b88e6244a773ae98d2e17332cb0e8c92e` (`UPSTREAM_PINNED_SHA`).
- The adapter rejects payloads whose `upstreamVersion` is not the pinned SHA.
- Updates never auto-deploy: `validateUpstreamUpdate` requires a full SHA,
  a review record (diff, license, security patterns), and explicit owner
  approval; `autoDeploy: true` is rejected outright.

## 3. What was built (partition P7, exclusive files)

- `apps/api/src/modules/quant/upstream.ts`
  - Registry of all **14** strategies/components, each with original
    research source, methodology, required data, instruments, execution
    assumptions, parameters, frequency, limitations, costs, risk,
    classification (10 standalone, 1 sizing, 1 execution, 1 factor,
    1 signal), certification status (none live-certified; research/paper
    only), and backtest/OOS/paper result fields honestly `not_run`/null.
    No proprietary hedge-fund performance is claimed or implied — e.g.
    All Weather here is the published risk-parity description, not
    Bridgewater's portfolio.
  - `adaptUpstreamPayload`: supplied-JSON → Trinity `Signal[]` with
    provenance (upstream version, timestamps); rejects malformed, stale
    (>72h default), future-dated, look-ahead, unpinned, gross-weight >2,
    and order/credential-shaped payloads (quantity/shares/side, broker,
    account, keys, live mode).
  - Bot inventory (**10**) extending `bots.ts` descriptors: source
    legitimacy, reporting-delay labels (13F quarterly/45-day and CFTC
    weekly are explicitly **not real-time**), cache/rate-limit/validation/
    attribution/failure-recovery policies, honest `not_configured`.
  - Desk inventory (**10**) mapped to Trinity research capabilities,
    explicitly not official integrations, partnerships, endorsements, or
    impersonation of Jane Street/Goldman/BlackRock/Point72/Citadel/
    Man Group/Microsoft/Google.
  - Security isolation policy + validator rejecting any config granting
    production credentials, customer data, payments, live broker,
    deployment, unrestricted shell/network; requires least privilege,
    network allowlist, scoped secrets, pinned deps, resource limits,
    timeouts, audit logging.
- `apps/api/src/modules/quant/quant-desk.ts`
  - APEX Head of Quant Desk coordination (no competing orchestrator;
    upstream head-of-desk/Astra not adopted): daily (data refresh/
    integrity, conditions, research, paper signals, risk, reconciliation,
    daily report), weekly (comparison, concentration, costs, deteriorating,
    candidates), monthly (financial reports, operating costs, risk-adjusted
    review, certification review, recommendations) workflows with
    exchange-calendar/market-hours fields, cost-minimization notes,
    checkpoints, and auditable decision records (evidence required; only
    owner records owner approvals).
  - OmniRoute policy: verified free models first, self-hosted next,
    NeoKens only within **USD 5/day** prepaid cap, selection by
    capability/reliability/context/cost, broker credentials inaccessible
    to research models (validator), untested compatibility never claimed
    (labelled `untested`, skipped unless explicit compatibility test).
  - Strategy selection scoring (conditions, OOS/paper performance,
    drawdown, volatility, costs, liquidity, correlation, parameter
    stability, data quality, operational reliability) — APEX recommends
    only; champion/challenger with challengers isolated in paper; AI
    cannot switch live strategies, modify risk, or deploy generated code
    (rejected; live actions disabled for every actor).
  - Natural-language command mapper (ES/EN): quant dashboard, run backtest,
    pause strategy, kill switch status, compare strategies, daily quant
    report, market intelligence summary, paper trading status, risk
    report, certification status, start paper experiment → structured
    paper workflows. Ambiguous or real-money language → owner approval
    required, never authorizes trades.
  - SENTINEL independent validation checklist (mathematics, data,
    look-ahead, survivorship, overfitting, costs, fills, liquidity,
    sizing, exposure, drawdown, broker compatibility, resilience) — all
    must pass, no bypass for any actor, upstream performance never trusted
    without independent reproduction.

## 4. Honest blockers / not done

- No bot is configured (no legitimate source credentials/terms accepted
  yet); all report `not_configured` and return no data.
- No strategy has Trinity backtest/OOS/paper results recorded in this
  registry (`not_run`); certification for paper promotion still requires
  the SENTINEL checklist with independent reproduction.
- Coordinator must wire `upstream.ts`/`quant-desk.ts` into
  `index.ts`/routes if desired (out of this partition's exclusive files).
- Live trading remains disabled; no broker, deployment, or spending was
  touched. Revenue baseline remains USD 0.
