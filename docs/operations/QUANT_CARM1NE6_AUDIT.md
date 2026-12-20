# QUANT — Carm1ne6/quant-strategies audit & integration verdict

Date: 2026-12-20 · Auditor: TRINITY QUANT (partition B) · Upstream HEAD: `0338f66`
(as reported by parent before the execution-risk block; **not** re-verified via git).

## Method & safety constraint

The upstream clone **failed an execution-risk check**. It was audited by plain
text viewing only (`muse.read` of LICENSE, README.md, AGENTS.md, directory
listings, requirements files, and selected text files `bots/_common.py`,
`astra/agent.py`). No git/package commands were run inside it, nothing was
executed, imported, or copied into TRIAPP. All TRIAPP quant code is an original
reimplementation from the published methodology the upstream cites.

## Advertised vs actual inventory

| Claim (README) | Observed on disk (text listing) | Verdict |
|---|---|---|
| 14 fund strategies | 14 folders under `strategies/` (+ `_lib/`): almgren-chriss-execution, aqr-betting-against-beta, aqr-carry-currency, aqr-century-trend, aqr-momentum-rank, aqr-tsmom, avellaneda-lee-stat-arb, bollerslev-variance-risk-premium, bridgewater-all-weather, fama-french-factors, pairs-trading-gatev, thorp-kelly-sizing, turtle-trading, worldquant-101-alphas | Matches count |
| 10 data bots | 10 folders under `bots/` (+ `_common.py`): cftc-hedge-fund-positioning, crypto-funding-oi, earnings-calendar-drift, factor-monitor, insider-buys, macro-regime, options-positioning, sec-13f-tracker, short-volume, vix-term-structure | Matches count |
| 10 desks | 10 folders under `skills/`: blackrock-tuner, citadel-fastfill, goldman-risk-report, google-forecast, head-of-desk, jane-street-gate, man-group-tick-store, market-maker, microsoft-alpha-factory, point72-streams | Matches count, but each is a `SKILL.md` instruction file referencing **external repos** (janestreet/agent_skills, gs-quant, qlib, TimesFM, ArcticDB, csp, HOLA, hftbacktest…) — the desk code is **not vendored** |
| 34 skills | 14 strategies + 10 bots + 10 desks = 34 `SKILL.md` entries listed in upstream AGENTS.md | Arithmetic matches |
| WorldQuant 101 alphas | README itself says **86 of 101** formulas | Advertised name overstates; subset only |
| Contest winning code (Jane Street/Optiver/Two Sigma) | Links table only; no contest code folders in the listing | **Not present** in repo |
| "GPT-6.3 Astra agent", persistent 24h | `astra/agent.py` + shell/PowerShell setup/night scripts; model name is a default string in code | Unverifiable claim; treated as marketing |
| Paper-first, no live orders, no broker keys | Consistent in README/AGENTS.md text; no broker-order tool visible in `astra/agent.py` text | Consistent as documented |

Spot-checked folders (`strategies/aqr-tsmom`, `bots/sec-13f-tracker`,
`skills/head-of-desk`) contain `SKILL.md` (+ `strategy.py`/`bot.py` for
strategies/bots). Full per-file verification was not performed (execution-risk
block) — inventory above is directory-level.

## License

MIT, Copyright (c) 2026 Carm1ne6 (LICENSE read in full). README notes desk
skills run on third-party repos that keep their own licenses. TRIAPP does not
copy upstream code, so no MIT notice is required for the reimplementation;
methodology attribution is recorded per strategy in code.

## Secret / network access patterns visible in text

- `astra/agent.py`: reads `OPENAI_API_KEY` from environment; runs strategy/bot
  scripts via `subprocess` (allow-listed paths, argument regex, 900s timeout);
  writes under `out/astra/`. Shell/PowerShell setup scripts exist
  (`astra/setup.sh|ps1`, `night.sh|ps1`, `desk.sh|ps1`) — **not read/executed**.
- `bots/_common.py`: `requests` GETs with disk cache under `bots/.cache/`,
  `SEC_USER_AGENT` env var, a default placeholder User-Agent
  (`admin@example.com`), TLS via system trust store + certifi, and a
  `curl_cffi` session with Chrome impersonation for yfinance.
- Requirements: pandas/numpy/scipy/yfinance/requests/openpyxl/lxml/matplotlib
  (strategies); + ccxt/curl_cffi/certifi (bots); openai (astra). Unpinned
  lower bounds only — supply-chain risk if installed as-is.
- Data sources claimed: SEC EDGAR, CFTC, FINRA, FRED, Cboe, Ken French/AQR,
  Binance/Bybit/OKX (ccxt), Yahoo Finance. Several need keys/terms/declared
  User-Agent despite the "no API keys" headline (SEC bots need
  `SEC_USER_AGENT`; FRED normally needs a key).

## Verdict

**DO NOT EXECUTE / DO NOT VENDOR upstream code** (execution-risk check failed;
unpinned deps; browser-impersonating HTTP; agent subprocess runner; shell
setup scripts). **DO integrate the published methodology** — AQR momentum/trend,
Turtle, Gatev pairs, All Weather risk parity, capped Kelly, Fama-French,
variance risk premium, Almgren-Chriss, betting-against-beta, currency carry,
Avellaneda-Lee, and a documented WorldQuant alpha subset — reimplemented as
original TRIAPP code with attribution, behind SENTINEL fail-closed risk,
paper-by-default modes, and honest `not_configured` data-bot/broker adapters.

## What was built in TRIAPP (partition B)

`apps/api/src/modules/quant/` — modes (paper default; live needs owner
authorization + certification + risk config; AI cannot change mode; paper/live
account/credential/queue separation), market-data validation (gaps/dupes/
stale/outliers, fail-closed freshness), deterministic strategy framework +
core strategies (trend, breakout, momentum, mean reversion, rebalancing,
pairs, regime) + methodology set above, event-driven backtester (t→t+1
anti-lookahead, commission/spread/slippage/delay/partial fills/cash
constraints, walk-forward, seeded Monte Carlo, cost sensitivity), analytics
(simulated vs live strictly separated), SENTINEL risk engine (all limits,
disabled-by-default short/leverage/margin/options/futures/derivatives/
unapproved crypto), emergency pause/kill (cancel ≠ liquidate, no
auto-liquidation, AI cannot override), NEXUS order intents (idempotency,
state machine, partial fills, reconciliation, paper broker, honest
`not_configured` live broker), experiment registry (immutable certified
records, champion/challenger on OOS), financial reporting separation
(deposits ≠ revenue, no auto-transfer), data-bot adapters (not_configured
without legitimate source config, reporting-delay labels), and
`QuantService` in `index.ts` for routes wiring.

Not done here (other partitions / owner): routes wiring, DB persistence,
live broker credentials, real market-data feeds. Live trading remains
disabled by default and was not enabled.
