# TRINITY QUANT — Open-Source Evaluation (§3)

Date: 2026-12-20. Method: read-only web documentation/license review only.
No upstream code was executed, vendored, installed or copied. Facts below
come from the cited sources (several are secondary reviews that quote the
upstream repo/license/PyPI metadata, checked Sep–Dec 2026); anything that
could not be verified from those sources is marked **UNVERIFIED** and must
be re-verified against the primary repository before any adoption. This is
not legal advice; license summaries are engineering notes.

Context: this repo is TypeScript/Node ≥22.5 (`package.json` engines), API
runtime deps are only `pg` + `zod` (+ internal contracts). TRINITY QUANT
already has original TS implementations of modes (paper default, live
disabled), strategies, event-driven backtester, analytics, SENTINEL risk,
paper order intents and reporting (`apps/api/src/modules/quant/`). Broker
direction in `REVENUE_QUANT_ARCHITECTURE.md` is Alpaca paper first. Adding
a Python/C# engine would duplicate existing modules and add a second
runtime, second dependency tree and second security surface — the bar for
adoption is therefore high, and the minimum suitable combination (below)
is **no new dependency now**.

Verdicts: `adopt` = suitable to add when its trigger condition is met;
`evaluate-later` = plausible future candidate, re-check then;
`reject` = do not adopt as a dependency for this repo.

---

## 1. QuantConnect/Lean — evaluate-later

- Maintenance: active; continuous builds from `master` (last push reported
  2026-11-25; GitHub Releases stale since 2017 because versioning moved to
  continuous builds). No pinnable release version verified — **UNVERIFIED**
  exact version to pin.
- License/commercial: Apache-2.0 engine, permissive for commercial use.
  Caveats: the LEAN CLI docs reportedly require a paid-tier QuantConnect
  organization, market data is separately licensed/priced, and some broker
  plugins are not public source.
- Dependency/security: very large C# solution + Docker image (reported
  ~14 GB compressed) or .NET SDK build; broker plugins hold live
  credentials; data/CLI terms add vendor lock-in surface.
- Runtime compat: C#/.NET 10 SDK to build; Python 3.11 algorithms via
  pythonnet. No TypeScript path — would be a separate service.
- Broker compat: broad (Interactive Brokers, Alpaca, TradeStation,
  tastytrade, Tradier, Schwab, crypto venues incl. Binance/Kraken/Coinbase).
- Infra: Docker or .NET host, own data directory (ships only sample data),
  separate deployment/observability.
- Execution: full event-driven live/paper execution, same algorithm class
  for backtest and live.
- Backtesting accuracy: strong model plug-ins (fill/fee/slippage/margin/
  settlement), but defaults reportedly assume complete fills and zero
  slippage — results depend entirely on configured models and data quality.
- Operational complexity: highest of the set.
- Verdict: **evaluate-later** — only if a future, owner-authorized live
  multi-asset requirement outgrows the in-repo TS engine; adopting now
  duplicates `backtest.ts`/`orders.ts`/`risk.ts` wholesale.
- Sources: https://fincodelabs.com/en/blog/quantconnect-lean-tutorial ·
  https://consultance.ai/blog/quantconnect-lean-review-2026 ·
  https://docs.ccxt.com/docs/comparisons/ccxt-vs-lean

## 2. freqtrade/freqtrade — reject

- Maintenance: very active; calendar releases roughly monthly (2026.10
  reported 2026-10-30).
- License/commercial: GPL-3.0 copyleft — distributing a combined/derived
  work triggers source-disclosure obligations under GPL terms; no
  commercial/dual license reported. Unacceptable license risk for a
  commercial division codebase.
- Dependency/security: Python + TA-Lib native dep (Docker recommended),
  holds exchange API keys, Telegram/web control surface.
- Runtime compat: Python 3.11+ per some sources, 3.12+ per others —
  exact floor **UNVERIFIED**; no TypeScript path.
- Broker compat: crypto exchanges only (Binance, Bybit, OKX, Kraken, etc.);
  no equities/Alpaca.
- Infra: own server/container, self-downloaded candle data.
- Execution: backtest → dry-run → live from one strategy class; FreqAI ML.
- Backtesting accuracy: documented assumptions, next-candle fills,
  lookahead/recursive bias tools; hyperopt overfitting is a known risk and
  funding-rate history gaps can distort futures backtests.
- Operational complexity: medium-high; duplicates in-repo bot/backtest.
- Verdict: **reject** — GPL-3.0 + crypto-only + Python duplicate of
  existing modules.
- Sources: https://cryptomarkets.tools/tools/freqtrade ·
  https://www.backtestscore.com/tools/freqtrade

## 3. AI4Finance-Foundation/FinRL — reject

- Maintenance: repo still receives fixes, but its own README redirects
  production/live users to FinRL-X (separate repo); this repo is positioned
  as education/benchmarking/research prototyping.
- License/commercial: MIT, commercial use allowed; trademark/name not
  covered; data-provider terms still apply.
- Dependency/security: heavy RL stack (Stable-Baselines3, ElegantRL from
  git master, RLlib, PyTorch-class deps), packaging issues reported (PyPI
  wheel declaring no deps, stale pins), old `alpaca_trade_api` SDK in the
  paper-trading path.
- Runtime compat: Python only; exact supported Python range **UNVERIFIED**.
- Broker compat: basic Alpaca paper/live, reportedly no order-level risk
  controls; data loaders for Yahoo/Alpaca/Binance/CCXT/others.
- Infra: notebooks/GPU-class training for DRL agents.
- Execution: research train-test-trade loop, not a production executor.
- Backtesting accuracy: weak fill model (fills at observed close + flat
  cost, no spread/slippage/next-bar delay); survivorship bias in the
  tutorial universe was only fixed in Oct 2026 per sources.
- Operational complexity: high for the value; RL policies are hard to
  audit against SENTINEL-style deterministic risk rules.
- Verdict: **reject** for this division (research reading only). The
  maintainers themselves point production use elsewhere.
- Sources: https://github.com/AI4Finance-Foundation/FinRL ·
  https://www.reviewramble.com/github-repos/finrl ·
  https://stockmarketstack.com/tools/finrl

## 4. microsoft/qlib — evaluate-later

- Maintenance: Microsoft Research project, large community; release
  cadence reportedly stalled (0.9.7 Aug 2025, 0.9.8 in docs/dev) — latest
  stable version **UNVERIFIED** from conflicting secondary sources.
- License/commercial: MIT, commercial use allowed with notice; data
  rights (e.g. Yahoo collector) separate.
- Dependency/security: heavy scientific/ML tree (NumPy/Cython core;
  LightGBM/XGBoost/PyTorch/TensorFlow in benchmark zoo), binary data
  format, stale bundled datasets (downloadable data ends ~2020).
- Runtime compat: Python 3.8–3.12 declared; no wheels for 3.13+ reported.
  No TypeScript path.
- Broker compat: none built in — research/backtest only, no live broker.
- Infra: own data collection/conversion, GPU for deep models, YAML `qrun`
  workflows, experiment recorder.
- Execution: none (order-execution research methods only).
- Backtesting accuracy: point-in-time database design and cost-aware
  reports are strengths; sample results are dataset-specific and the
  default universe/data are China A-share oriented and stale.
- Operational complexity: high; a research platform, not a component.
- Verdict: **evaluate-later** — only as an offline ML factor-research
  sidecar if/when that research is owner-authorized; never in the trading
  path.
- Sources: https://consultance.ai/blog/qlib-review-2026 ·
  https://repoforai.com/repo/microsoft/qlib ·
  https://stockmarketstack.com/tools/qlib

## 5. polakowo/vectorbt — reject

- Maintenance: active again; 1.0.0 (2026-04-22), 1.1.0 (2026-07-05),
  1.2.0 reported 2026-10-19; optional Rust backend.
- License/commercial: Apache-2.0 **with Commons Clause** — source-available,
  not OSI open source; forbids selling a product/service whose value
  derives substantially from the software. For a commercial division that
  may sell services, this is a live legal blocker; PRO edition is paid and
  reportedly private/non-commercial by default.
- Dependency/security: pandas/NumPy/Numba (+ optional Rust), wide optional
  dependency set with more restrictive licenses possible.
- Runtime compat: Python ≥3.11,<3.15; current line expects pandas 3 /
  NumPy 2.4+. No TypeScript path.
- Broker compat: none — no live trading, no broker connection.
- Infra: local Python research environment.
- Execution: none.
- Backtesting accuracy: very fast vectorized parameter sweeps; vectorized
  fills are an approximation vs event-driven execution and invite
  overfitting via mass sweeps.
- Operational complexity: medium as a library, but license review cost is
  the real cost.
- Verdict: **reject** as a dependency — Commons Clause commercial
  restriction + duplicates `backtest.ts`.
- Sources: https://stockmarketstack.com/tools/vectorbt ·
  https://pythonparatrading.com/en/python-trading-course/level-2/vectorbt-parameter-sweeps/

## 6. mementum/backtrader — reject

- Maintenance: unmaintained — last commit and last PyPI release
  1.9.78.123 both 2023-04-19; issues disabled; community forks are
  bugfix-only or older.
- License/commercial: GPL-3.0 copyleft, no dual/commercial tier.
- Dependency/security: pure Python, minimal deps (matplotlib optional) —
  but no security fixes since 2023 and broker/data integrations rot as
  external APIs move.
- Runtime compat: classifiers stop at Python 3.7; anecdotal runs on modern
  Python are not a support commitment. No TypeScript path.
- Broker compat: legacy connectors (Interactive Brokers via old IbPy,
  Oanda v1-era) — effectively stale.
- Infra: trivial local install.
- Execution: event-driven backtest + legacy live connectors.
- Backtesting accuracy: mature, configurable commissions/slippage,
  next-bar semantics; no walk-forward/options modelling.
- Operational complexity: low to run, high to own (we would become the
  maintainer).
- Verdict: **reject** — unmaintained + GPL-3.0.
- Sources: https://www.backtestscore.com/tools/backtrader ·
  https://quantzee.com/glossary/backtrader/

## 7. ccxt/ccxt — evaluate-later (first candidate if crypto is authorized)

- Maintenance: extremely active (100k+ commits, frequent releases across
  npm/PyPI/etc.); exact current version **UNVERIFIED** here (4.5.98 cited
  Sep 2026 in CCXT's own comparison docs).
- License/commercial: MIT, commercial use explicitly allowed with notice;
  "use at your own risk", no warranty. (Separate commercial/Pro offerings
  exist for some streaming features — verify before relying on them.)
- Dependency/security: the only candidate native to this stack
  (TypeScript trunk, Node 18+), minimal deps; but it is a huge surface —
  100+ exchange adapters — and private endpoints need exchange API keys,
  so key scoping/rate-limit discipline is on us.
- Runtime compat: JavaScript/TypeScript (also Python/PHP/C#/Go/Java/Rust
  generated from the TS source). Fits Node ≥22.5.
- Broker compat: 100+ crypto exchanges/prediction markets; **no equities
  broker** (no Alpaca) — does not serve the current paper-equities path.
- Infra: in-process library; no extra service.
- Execution: order placement/market data library only — no strategy
  engine, no backtester, no risk layer (ours stays authoritative).
- Backtesting accuracy: N/A (no backtester).
- Operational complexity: low-medium; per-exchange quirks remain.
- Verdict: **evaluate-later** — the single sensible future adoption, and
  only if/when the owner authorizes a crypto venue; pin an exact version,
  audit the one adapter used, keep keys trade-only/no-withdrawal. Not
  installed now: no crypto venue is authorized and unused adapters are
  pure attack surface.
- Sources: https://github.com/ccxt/ccxt ·
  https://docs.ccxt.com/docs/comparisons/ccxt-vs-lean

## 8. alpacahq/alpaca-py — evaluate-later (only with a Python sidecar)

- Maintenance: active official SDK; 0.45.0 reported 2026-11-05; the older
  `alpaca-trade-api` repo was archived 2026-06-17 (do not use it).
- License/commercial: Apache-2.0, permissive.
- Dependency/security: pydantic-based models, requests/websockets-class
  deps; one offline review reported order POST retries on 429/504 and no
  HTTP timeout — idempotency/timeout behaviour must be verified before any
  live use. Holds broker keys.
- Runtime compat: Python ≥3.10 per packaging metadata (README says 3.11+ —
  discrepancy noted); no TypeScript — this repo would need a Python
  sidecar just for an SDK.
- Broker compat: Alpaca only — exactly the planned paper broker; paper
  and live are separate hosts/keys, `paper=True` default.
- Infra: in-process Python library + Alpaca account/keys.
- Execution: full Trading/Market Data/Broker APIs incl. streaming.
- Backtesting accuracy: N/A (SDK); Alpaca paper fills ignore market
  impact/queue position/fees/dividends per Alpaca docs — paper results
  flatter strategies and are simulated, never revenue.
- Operational complexity: low in Python, medium here (second runtime).
- Verdict: **evaluate-later** — prefer calling Alpaca's REST/WebSocket APIs
  directly from TypeScript with the existing stack (no new dependency,
  paper keys only, owner-authorized) over adopting a Python SDK; revisit
  only if a Python research sidecar is approved for other reasons.
- Sources: https://github.com/alpacahq/alpaca-py ·
  https://fincodelabs.com/en/blog/alpaca-api-python

## 9. robertmartin8/PyPortfolioOpt — evaluate-later

- Maintenance: revived under new stewardship (repo moved to the
  PyPortfolio org, old URL redirects); 1.6.0 on 2026-02-26 after ~14
  months without a release; sizeable open-issue backlog.
- License/commercial: MIT core; optional extras pull GPLv3 solvers
  (ecos/cvxopt) — install extras deliberately, never by reflex.
- Dependency/security: cvxpy + NumPy/pandas/SciPy/scikit-learn core —
  heavy native solver tree for a weights calculator.
- Runtime compat: Python ≥3.10,<3.15. No TypeScript path.
- Broker compat: none (optimization library; discrete allocation output
  only).
- Infra: local Python; solver choice affects results/reproducibility.
- Execution: none.
- Backtesting accuracy: N/A; mean-variance outputs are notoriously
  sensitive to expected-return/covariance estimation error — shrinkage/
  HRP/Black-Litterman options mitigate but do not remove this.
- Operational complexity: medium; estimation governance is the real work.
- Verdict: **evaluate-later** — reference for optimizer methodology
  (reimplement the needed estimator in TS, as with other strategies) or
  offline research sidecar; not a runtime dependency.
- Sources: https://stockmarketstack.com/tools/pyportfolioopt ·
  https://raw.githubusercontent.com/robertmartin8/PyPortfolioOpt/HEAD/pyproject.toml

## 10. ranaroussi/quantstats — reject

- Maintenance: active again in 2025–2026 (pushes reported Nov 2026);
  latest version conflicting in sources (0.0.81 vs 0.0.86) — **UNVERIFIED**.
- License/commercial: Apache-2.0, permissive.
- Dependency/security: heavy for metrics — pandas/NumPy/SciPy/matplotlib/
  seaborn/tabulate/**yfinance** (network data fetching inside an analytics
  lib is an unwanted side effect); no security policy reported.
- Runtime compat: Python ≥3.10. No TypeScript path.
- Broker compat: none.
- Execution: none. Backtesting: none — it profiles a returns series.
- Backtesting accuracy: N/A; metric definitions still need checking
  against our conventions (annualization, risk-free, drawdown).
- Operational complexity: low, but duplicates `analytics.ts`/`reporting.ts`
  which already implement Sharpe/Sortino/Calmar/drawdown/profit-factor
  with simulated-vs-live separation.
- Verdict: **reject** as a dependency — duplicate capability, heavy tree;
  usable as a metric checklist reference only.
- Sources: https://github.com/ranaroussi/quantstats ·
  https://grasppy.com/radar/repo/ranaroussi/quantstats/

## 11. hummingbot/hummingbot — reject

- Maintenance: active; releases every ~5–8 weeks (2.18.0 reported
  2026-11-20, including fixes for two remote-code-execution flaws — a
  reminder of its attack surface).
- License/commercial: Apache-2.0, permissive; foundation funded by
  exchange sponsorships/fee shares (incentive alignment to note).
- Dependency/security: Python + Cython, encrypted keystore for exchange/
  wallet keys, optional API server/Gateway/LLM harness repos — large
  credential-bearing surface.
- Runtime compat: Python (exact supported range **UNVERIFIED**); Gateway
  is TypeScript but for DEX access. No fit with this API.
- Broker compat: 26 spot + 20 perpetual CEX connectors plus DEX via
  Gateway; no equities/Alpaca.
- Infra: own server/container, long-running bots, websocket feeds.
- Execution: market-making/arbitrage/HFT-style bots (V1 strategies, V2
  controllers/executors), paper connector available.
- Backtesting accuracy: V2 controller backtesting exists but is secondary
  to live quoting; market-making fills are queue/impact sensitive and
  backtests flatter them.
- Operational complexity: high; scope (HFT market making) is outside the
  division's paper-first, risk-gated mandate.
- Verdict: **reject** — scope mismatch, credential surface, Python/Cython
  duplicate runtime.
- Sources: https://cryptomarkets.tools/tools/hummingbot ·
  https://fintechrankings.com/data-devtools/hummingbot/

## 12. OpenBB-finance/OpenBB — evaluate-later

- Maintenance: stewardship transition — OpenBB Inc. announced wind-down
  2026-08-25; code now stewarded by non-profit OpenBQ (repo redirects to
  openbq-org), v5.0.0 released 2026-09-29. Long-term maintenance capacity
  **UNVERIFIED**.
- License/commercial: Apache-2.0 from v5 (permissive, commercial/hosted
  use allowed with notices); v4 and earlier remain AGPL-3.0 — pin ≥5 and
  verify the installed version's license. Provider data rights are
  separate and often require paid keys/terms.
- Dependency/security: large provider-extension tree; each provider is a
  credential + upstream-terms surface; REST API/MCP server options expand
  exposure if enabled.
- Runtime compat: Python 3.10–3.14 (v5). No TypeScript path.
- Broker compat: none for execution — data/research platform.
- Infra: Python package, optional API server; own provider keys.
- Execution: none. Backtesting: not a backtesting engine.
- Backtesting accuracy: N/A; data quality/provenance varies by provider
  and must be validated before research use.
- Operational complexity: medium-high (provider management).
- Verdict: **evaluate-later** — possible offline research data sidecar
  (core + individually vetted providers only) if a data need is proven;
  not a runtime dependency and never an execution path.
- Sources: https://consultance.ai/blog/openbb-review-2026 ·
  https://www.exploreai.directory/open-source-alternatives/openbb

---

## Minimum suitable combination for this TypeScript repo

**Adopt nothing now.** The in-repo TS quant module already covers
strategies, backtesting, analytics, risk, paper orders and reporting;
every Python/C# candidate either duplicates it, carries a copyleft or
Commons-Clause restriction (freqtrade, backtrader, vectorbt), is
unmaintained (backtrader), is research-only (FinRL, Qlib, PyPortfolioOpt,
quantstats, OpenBB), or is scope-mismatched (Hummingbot). Paper default
and live-disabled remain unchanged; no returns are promised by any of
this — simulated/paper results are not verified business revenue.

Future triggers, in order:

1. **Alpaca paper (equities):** direct REST/WebSocket from TypeScript,
   zero new dependencies, owner-supplied paper keys only. (alpaca-py only
   if a Python sidecar is separately approved.)
2. **Crypto venue authorized by owner:** `ccxt` (MIT, TypeScript-native),
   exact version pinned, single adapter audited, trade-only keys.
3. **Offline research need proven:** Qlib / PyPortfolioOpt / OpenBB as
   isolated, non-trading sidecars with their own SBOM entries — outputs
   enter TRINITY QUANT only as reviewed signals/data, never as execution.

Before any adoption: re-verify license + version + maintenance on the
primary repository, pin exact versions, run dependency vulnerability
scanning, update `QUANT_SBOM.md`, and obtain explicit owner authorization.
