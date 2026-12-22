"use client";

import { useCallback, useEffect, useState } from "react";
import {
  createKdpProject,
  createRevenueBusiness,
  createRevenueProduct,
  evaluateMarketplace,
  fetchKdpProjects,
  fetchPilotCatalogue,
  fetchQuantBots,
  fetchQuantExperiments,
  fetchQuantRiskPolicy,
  fetchQuantStatus,
  fetchQuantStrategies,
  fetchQuantUpstream,
  fetchQuantBrokers,
  fetchQuantDesk,
  fetchQuantDivision,
  fetchQwen4Status,
  fetchGrowthStatus,
  fetchGrowthPilots,
  fetchVenturesStatus,
  fetchVenturesPilots,
  fetchRevenueBusinessTypes,
  fetchRevenueFinanceReport,
  fetchRevenueMarketplaces,
  fetchRevenueOverview,
  fetchRevenueProducts,
  kdpProjectAction,
  prepareMarketingCampaign,
  quantEmergencyAction,
  quoteKdpRoyalty,
  revenueBusinessAction,
  runQuantBacktest,
  setKdpMetadata,
  type KdpProjectSummary,
  type QuantStatusResponse,
  type RevenueOverviewResponse,
  type RoyaltyQuoteResponse,
} from "../lib/api-client";

/**
 * Partition D workspaces. Every control calls a real /v1/revenue/* or
 * /v1/quant/* route or is disabled with the reason shown. No fabricated
 * metrics: verified revenue is USD 0 until real sales, marketplaces show
 * manual/not_configured honestly, quant is paper with live disabled.
 */
export function RevenueQuantWorkspace(props: {
  apiBaseUrl: string;
  workspaceId: string;
  bearerToken: string;
  view: "REVENUE" | "QUANT";
}) {
  const { apiBaseUrl, workspaceId, bearerToken, view } = props;
  const ready = workspaceId.trim().length > 0 && bearerToken.trim().length > 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [overview, setOverview] = useState<RevenueOverviewResponse | null>(null);
  const [businessTypes, setBusinessTypes] = useState<Array<{ id: string; displayName: string; priority: string }>>([]);
  const [pilots, setPilots] = useState<Array<{ id: string; kind: string; title: string; status: string }>>([]);
  const [projects, setProjects] = useState<KdpProjectSummary[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; status: string; basePriceMinor: number; currency: string }>>([]);
  const [marketplaces, setMarketplaces] = useState<Array<{ definition: { id: string; displayName: string; manualOnly: boolean; setupInstructions: string }; connection: { state: string } | null; apiConnected: boolean }>>([]);
  const [financeNet, setFinanceNet] = useState<string | null>(null);
  const [quantStatus, setQuantStatus] = useState<QuantStatusResponse | null>(null);
  const [strategies, setStrategies] = useState<Array<{ id: string; description: string }>>([]);
  const [bots, setBots] = useState<Array<{ descriptor: { id: string; reportingDelay: string }; status: string }>>([]);
  const [experiments, setExperiments] = useState<Array<{ id: string; strategyId: string; certified: boolean }>>([]);
  const [riskSummary, setRiskSummary] = useState<string | null>(null);
  const [backtestSummary, setBacktestSummary] = useState<string | null>(null);
  const [fullSpecSummary, setFullSpecSummary] = useState<string | null>(null);
  const [royalty, setRoyalty] = useState<RoyaltyQuoteResponse["royaltyQuote"] | null>(null);

  const [bizType, setBizType] = useState("kdp_publishing");
  const [bizName, setBizName] = useState("");
  const [bookTitle, setBookTitle] = useState("");
  const [bookAuthor, setBookAuthor] = useState("");
  const [bookBusinessId, setBookBusinessId] = useState("");
  const [illustrations, setIllustrations] = useState(40);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [listPriceMinor, setListPriceMinor] = useState(999);
  const [productName, setProductName] = useState("");
  const [campaignTitle, setCampaignTitle] = useState("");
  const [strategyId, setStrategyId] = useState("trend-ma-cross");
  const [haltReason, setHaltReason] = useState("Owner control from web workspace");

  const run = useCallback(async (fn: () => Promise<string>) => {
    setBusy(true); setError(null);
    try { setNotice(await fn()); }
    catch (err) { setError(err instanceof Error ? err.message : "Request failed (fail-closed)."); }
    finally { setBusy(false); }
  }, []);

  const loadRevenue = useCallback(async () => {
    const [ov, types, pilotRes, kdp, prod, mkt, fin] = await Promise.all([
      fetchRevenueOverview(apiBaseUrl, workspaceId, bearerToken),
      fetchRevenueBusinessTypes(apiBaseUrl, workspaceId, bearerToken),
      fetchPilotCatalogue(apiBaseUrl, workspaceId, bearerToken),
      fetchKdpProjects(apiBaseUrl, workspaceId, bearerToken),
      fetchRevenueProducts(apiBaseUrl, workspaceId, bearerToken),
      fetchRevenueMarketplaces(apiBaseUrl, workspaceId, bearerToken),
      fetchRevenueFinanceReport(apiBaseUrl, workspaceId, bearerToken),
    ]);
    setOverview(ov); setBusinessTypes(types.businessTypes); setPilots(pilotRes.pilots);
    setProjects(kdp.projects); setProducts(prod.products); setMarketplaces(mkt.marketplaces);
    setFinanceNet(fin.report.totals.length
      ? fin.report.totals.map((t) => `${t.currency} net ${t.netMinor} minor`).join(" · ")
      : "No actual finance entries yet (USD 0).");
    if (!bookBusinessId && ov.businesses[0]) setBookBusinessId(ov.businesses[0].id);
    if (!selectedProjectId && kdp.projects[0]) setSelectedProjectId(kdp.projects[0].id);
  }, [apiBaseUrl, workspaceId, bearerToken, bookBusinessId, selectedProjectId]);

  const loadQuant = useCallback(async () => {
    const [status, strat, risk, botRes, exp, upstream, brokers, desk, division, qwen4, growth, pilots, ventures, venturePilots] = await Promise.all([
      fetchQuantStatus(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantStrategies(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantRiskPolicy(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantBots(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantExperiments(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantUpstream(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantBrokers(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantDesk(apiBaseUrl, workspaceId, bearerToken),
      fetchQuantDivision(apiBaseUrl, workspaceId, bearerToken),
      fetchQwen4Status(apiBaseUrl, workspaceId, bearerToken),
      fetchGrowthStatus(apiBaseUrl, workspaceId, bearerToken),
      fetchGrowthPilots(apiBaseUrl, workspaceId, bearerToken),
      fetchVenturesStatus(apiBaseUrl, workspaceId, bearerToken),
      fetchVenturesPilots(apiBaseUrl, workspaceId, bearerToken),
    ]);
    setFullSpecSummary(
      `Carm1ne6 upstream pinned ${upstream.pinnedSha.slice(0, 7)}: ${upstream.strategies.length} strategies / ` +
      `${upstream.bots.length} bots / ${upstream.desks.length} desks (isolated adapter, none live-certified) · ` +
      `brokers: ${brokers.brokers.map((b) => b.id).join(", ")} (not_configured, live disabled) · ` +
      `${desk.coordinator}: ${desk.workflows.map((w) => w.cadence).join("/")} workflows · ` +
      `division baseline USD 0 (deposits != revenue) · ` +
      `Qwen4 ${qwen4.controlCenter.qwen4.modelId}: ${qwen4.config.status}, connected=${qwen4.controlCenter.qwen4.connected}, ` +
      `free-only=${qwen4.config.freeOnly}, paid fallback=${qwen4.config.aiPaidFallbackEnabled}, budget USD ${qwen4.config.aiDailyBudgetUsd}/day. ` +
      `${qwen4.honesty} Growth: ${growth.automationMode}, outbound=${growth.outboundEnabled}, publication=${growth.externalPublicationEnabled}, Sellbird ${growth.sellbirdLicenseReview}, pilots ${pilots.pilots.length} sandbox. Ventures: outbound=${ventures.outboundEnabled}, publication=${ventures.externalPublicationEnabled}, CRM=${ventures.authoritativeCrm}, production=${ventures.productionStatus}, pilots ${venturePilots.pilots.filter((p) => p.passed).length}/${venturePilots.pilots.length} sandbox passed, verified revenue USD ${ventures.verifiedRevenueUsd}.`,
    );
    setQuantStatus(status); setStrategies(strat.strategies); setBots(botRes.bots);
    setExperiments(exp.experiments);
    const limits = risk.riskLimits as { maxOrderNotional?: number; maxDailyLoss?: number; universe?: string[] };
    setRiskSummary(
      `Max order ${limits.maxOrderNotional ?? "?"} · max daily loss ${limits.maxDailyLoss ?? "?"} · universe ${(limits.universe ?? []).length} symbols (empty = fail-closed, orders rejected)`,
    );
  }, [apiBaseUrl, workspaceId, bearerToken]);

  useEffect(() => {
    if (!ready) return;
    void run(async () => {
      if (view === "REVENUE") await loadRevenue(); else await loadQuant();
      return `${view} workspace loaded from live API.`;
    });
    // Load once per destination/workspace; explicit Refresh reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, workspaceId, ready]);

  if (!ready) {
    return (
      <p className="muted" role="status">
        {view} workspace is disabled until an owner session and a workspace ID are set
        (APEX tab login + workspace selection). No data is shown without authorization.
      </p>
    );
  }

  const businesses = overview?.businesses ?? [];
  const selectedProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div>
      <div className="status-row">
        <button type="button" className="action-btn" disabled={busy}
          onClick={() => void run(async () => {
            if (view === "REVENUE") await loadRevenue(); else await loadQuant();
            return "Refreshed from live API.";
          })}>
          Refresh {view === "REVENUE" ? "Revenue" : "Quant"}
        </button>
        {notice && <span className="status-chip" role="status">{notice}</span>}
        {error && <span className="status-chip" role="alert">{error}</span>}
      </div>

      {view === "REVENUE" && (
        <>
          <p className="muted">
            Digital Revenue Engine. Verified revenue: $
            {((overview?.verifiedRevenueCents ?? 0) / 100).toFixed(2)} — stays USD 0 until
            real collected sales. Forecasts never mix with actuals; publishing/spend are
            approval-gated server-side.
          </p>
          <div className="status-row">
            <span className="status-chip">Businesses: {businesses.length}</span>
            <span className="status-chip">Finance (actual): {financeNet ?? "not loaded"}</span>
            <span className="status-chip">
              Outstanding royalties: {(overview?.outstandingRoyalties ?? [])
                .map((o) => `${o.currency} ${o.outstandingMinor}`).join(" · ") || "0"}
            </span>
            <span className="status-chip">
              Pending approvals: {overview?.pendingApprovals.length ?? 0}
            </span>
          </div>
          {(overview?.pendingApprovals ?? []).map((a) => (
            <div key={a.id} className="status-row">
              <span className="status-chip">Approval {a.actionType} → {a.targetId}: {a.summary}</span>
            </div>
          ))}

          <h3>Businesses</h3>
          {businesses.length === 0 && <p className="muted">No businesses yet. Create the first supervised business below (spend cap USD 0 by default).</p>}
          {businesses.map((b) => (
            <div key={b.id} className="status-row">
              <span className="status-chip">
                {b.name} · {b.typeId} · {b.brandId} · {b.status} · {b.automationMode} ·
                cap {b.budget.dailySpendCapMinor}/day {b.budget.currency} prepaid-only
              </span>
              <button type="button" className="nav-btn" disabled={busy}
                onClick={() => void run(async () => {
                  await revenueBusinessAction(apiBaseUrl, bearerToken, "pause",
                    { workspaceId, businessId: b.id, reason: "Paused from web workspace" });
                  await loadRevenue(); return `${b.name} paused.`;
                })}>Pause</button>
              <button type="button" className="nav-btn" disabled={busy}
                onClick={() => void run(async () => {
                  await revenueBusinessAction(apiBaseUrl, bearerToken, "resume",
                    { workspaceId, businessId: b.id });
                  await loadRevenue(); return `${b.name} resumed (owner).`;
                })}>Resume (owner)</button>
              <button type="button" className="nav-btn" disabled={busy}
                onClick={() => void run(async () => {
                  await revenueBusinessAction(apiBaseUrl, bearerToken, "emergency-stop",
                    { workspaceId, businessId: b.id, reason: "Emergency stop from web workspace" });
                  await loadRevenue(); return `${b.name} emergency-stopped.`;
                })}>Emergency stop</button>
            </div>
          ))}
          <div className="status-row">
            <select aria-label="Business type" value={bizType} onChange={(e) => setBizType(e.target.value)}>
              {businessTypes.map((t) => (
                <option key={t.id} value={t.id}>{t.priority} · {t.displayName}</option>
              ))}
            </select>
            <input type="text" placeholder="Business name" value={bizName}
              onChange={(e) => setBizName(e.target.value)} aria-label="Business name" />
            <button type="button" className="action-btn" disabled={busy || !bizName.trim()}
              title={!bizName.trim() ? "Enter a business name first" : undefined}
              onClick={() => void run(async () => {
                const res = await createRevenueBusiness(apiBaseUrl, bearerToken,
                  { workspaceId, typeId: bizType, name: bizName.trim() });
                setBizName(""); await loadRevenue();
                return `Created ${res.business.name} (supervised, USD 0 spend cap).`;
              })}>Create business</button>
          </div>

          <h3>KDP Studio</h3>
          <p className="muted">
            Guided manual publishing only — KDP has no public publishing API. Pilot specs are
            SAMPLE ({pilots.length} loaded), never publishable.
          </p>
          {projects.length === 0 && <p className="muted">No KDP projects yet.</p>}
          {projects.map((p) => (
            <div key={p.id} className="status-row">
              <button type="button" className="status-chip" onClick={() => setSelectedProjectId(p.id)}>
                {p.workingTitle} · stage {p.stage} · {p.specs.trimWidthIn}×{p.specs.trimHeightIn}in ·
                {p.specs.illustrationCount} illustrations · {p.specs.pageCount} pages
                {p.isSample ? " · SAMPLE" : ""}
              </button>
            </div>
          ))}
          <div className="status-row">
            <select aria-label="KDP business" value={bookBusinessId}
              onChange={(e) => setBookBusinessId(e.target.value)}>
              <option value="">Select business…</option>
              {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <input type="text" placeholder="Working title" value={bookTitle}
              onChange={(e) => setBookTitle(e.target.value)} aria-label="Working title" />
            <input type="text" placeholder="Author name" value={bookAuthor}
              onChange={(e) => setBookAuthor(e.target.value)} aria-label="Author name" />
            <input type="number" min={1} max={200} value={illustrations}
              onChange={(e) => setIllustrations(Number(e.target.value))}
              aria-label="Illustration count" />
            <button type="button" className="action-btn"
              disabled={busy || !bookBusinessId || !bookTitle.trim() || !bookAuthor.trim()}
              title={!bookBusinessId ? "Create/select a business first" : undefined}
              onClick={() => void run(async () => {
                const res = await createKdpProject(apiBaseUrl, bearerToken, {
                  workspaceId, businessId: bookBusinessId, category: "adult_coloring",
                  workingTitle: bookTitle.trim(), authorName: bookAuthor.trim(),
                  illustrationCount: illustrations,
                });
                setSelectedProjectId(res.project.id); await loadRevenue();
                return `KDP project created at stage ${res.project.stage} (${res.project.specs.pageCount} pages).`;
              })}>Create coloring-book project</button>
          </div>
          <div className="status-row">
            <input type="number" min={0} value={listPriceMinor}
              onChange={(e) => setListPriceMinor(Number(e.target.value))}
              aria-label="List price minor units" />
            <button type="button" className="nav-btn" disabled={busy}
              onClick={() => void run(async () => {
                const res = await quoteKdpRoyalty(apiBaseUrl, bearerToken, {
                  workspaceId, listPriceMinor,
                  pageCount: selectedProject?.specs.pageCount ?? 84,
                });
                setRoyalty(res.royaltyQuote);
                return `Royalty quote (${res.royaltyQuote.scheduleVersion}): ${res.royaltyQuote.royaltyPerUnitMinor} minor/unit.`;
              })}>Royalty calculator</button>
            <button type="button" className="nav-btn" disabled={busy || !selectedProject}
              title={!selectedProject ? "Select a KDP project first" : undefined}
              onClick={() => void run(async () => {
                if (!selectedProject) return "No project selected.";
                await setKdpMetadata(apiBaseUrl, bearerToken, {
                  workspaceId, projectId: selectedProject.id, listPriceMinor,
                  description: selectedProject.workingTitle,
                  keywords: ["coloring book"], bisacCategories: ["ART015000"],
                });
                const rights = await kdpProjectAction(apiBaseUrl, bearerToken, "rights-screen",
                  { workspaceId, projectId: selectedProject.id });
                const preflight = await kdpProjectAction(apiBaseUrl, bearerToken, "preflight",
                  { workspaceId, projectId: selectedProject.id });
                const quote = await kdpProjectAction(apiBaseUrl, bearerToken, "royalty-quote",
                  { workspaceId, projectId: selectedProject.id });
                await loadRevenue();
                const gate = (passed: boolean | undefined) =>
                  passed === undefined ? "not reported" : passed ? "passed" : "failed";
                return `Rights ${gate((rights as { rightsScreen?: { passed?: boolean } }).rightsScreen?.passed)} · ` +
                  `preflight ${gate((preflight as { preflight?: { passed?: boolean } }).preflight?.passed)} · ` +
                  `royalty/unit ${(quote as { royaltyQuote?: { royaltyPerUnitMinor?: number } }).royaltyQuote?.royaltyPerUnitMinor} minor. ` +
                  "Package generation stays approval-gated + manual-required.";
              })}>Set price + rights + preflight + quote</button>
          </div>
          {royalty && (
            <div className="status-row">
              <span className="status-chip">
                List {royalty.listPriceMinor} · rate {royalty.royaltyRateBps / 100}% · gross{" "}
                {royalty.grossRoyaltyMinor} · printing {royalty.printingCostMinor} · royalty/unit{" "}
                {royalty.royaltyPerUnitMinor} minor ({royalty.scheduleVersion})
                {royalty.warnings.length ? ` · ${royalty.warnings.join("; ")}` : ""}
              </span>
            </div>
          )}

          <h3>Product Studio &amp; Marketplaces</h3>
          {products.length === 0 && <p className="muted">No digital products yet.</p>}
          {products.map((p) => (
            <div key={p.id} className="status-row">
              <span className="status-chip">{p.name} · {p.status} · {p.basePriceMinor} {p.currency} minor</span>
            </div>
          ))}
          <div className="status-row">
            <input type="text" placeholder="Product name" value={productName}
              onChange={(e) => setProductName(e.target.value)} aria-label="Product name" />
            <button type="button" className="action-btn"
              disabled={busy || !productName.trim() || !bookBusinessId}
              title={!bookBusinessId ? "Select a business first" : undefined}
              onClick={() => void run(async () => {
                await createRevenueProduct(apiBaseUrl, bearerToken, {
                  workspaceId, businessId: bookBusinessId,
                  name: productName.trim(), basePriceMinor: 1200,
                });
                setProductName(""); await loadRevenue();
                return "Draft product created (publish-ready stays approval-gated).";
              })}>Create draft product</button>
          </div>
          {marketplaces.map((m) => (
            <div key={m.definition.id} className="status-row">
              <span className="status-chip">
                {m.definition.displayName}: {m.connection?.state ?? "not evaluated"}
                {m.definition.manualOnly ? " (manual-only)" : ""}
                {m.apiConnected ? " · API connected (verified)" : " · API not connected"}
              </span>
              <button type="button" className="nav-btn" disabled={busy}
                onClick={() => void run(async () => {
                  const res = await evaluateMarketplace(apiBaseUrl, bearerToken,
                    { workspaceId, marketplaceId: m.definition.id });
                  await loadRevenue();
                  return `${m.definition.displayName}: ${res.connection.state}. ${res.connection.setupInstructions}`;
                })}>Evaluate</button>
            </div>
          ))}

          <h3>Marketing preparation (never publishes)</h3>
          <div className="status-row">
            <input type="text" placeholder="Campaign title" value={campaignTitle}
              onChange={(e) => setCampaignTitle(e.target.value)} aria-label="Campaign title" />
            <button type="button" className="action-btn"
              disabled={busy || !campaignTitle.trim() || !bookBusinessId}
              title={!bookBusinessId ? "Select an active business first" : undefined}
              onClick={() => void run(async () => {
                const res = await prepareMarketingCampaign(apiBaseUrl, bearerToken, {
                  workspaceId, businessId: bookBusinessId, title: campaignTitle.trim(),
                  copy: campaignTitle.trim(), audience: "opted-in audience only",
                });
                return `Campaign ${res.campaign.status} via ${res.campaign.channel}. ${res.note}`;
              })}>Prepare campaign draft (approval-gated)</button>
          </div>
        </>
      )}

      {view === "QUANT" && (
        <>
          <div className="status-row" role="status">
            <span className="status-chip">
              MODE: {(quantStatus?.mode ?? "paper").toUpperCase()} · live{" "}
              {quantStatus?.liveEnabled ? "ENABLED" : "DISABLED"} · broker live:{" "}
              {quantStatus?.broker.live ?? "not_configured"} · paper: simulated
            </span>
            <span className="status-chip">
              Halts: {quantStatus?.halts.length
                ? quantStatus.halts.map((h) => `${h.scope}:${h.level}`).join(", ")
                : "none"}
            </span>
          </div>
          <p className="muted">
            {quantStatus?.note ?? "Paper is the default; live requires owner authorization, certification, risk config, and a configured broker."}{" "}
            Simulated performance is never revenue. AI/agent callers cannot change mode,
            resume the kill switch, or submit live orders (enforced server-side).
          </p>
          <div className="status-row">
            <span className="status-chip">Risk: {riskSummary ?? "not loaded"}</span>
            <span className="status-chip">
              Order routing configured: {quantStatus?.orderRoutingConfigured ? "yes" : "no (fail-closed)"}
            </span>
          </div>

          <h3>Strategies ({strategies.length})</h3>
          {strategies.map((s) => (
            <div key={s.id} className="status-row">
              <span className="status-chip">{s.id} — {s.description}</span>
            </div>
          ))}

          <h3>Backtest (simulated, supplied bars)</h3>
          <p className="muted">
            Runs on a labeled synthetic deterministic fixture generated in your browser —
            not market data. Real research supplies real bars via POST /v1/quant/backtest.
          </p>
          <div className="status-row">
            <select aria-label="Backtest strategy" value={strategyId}
              onChange={(e) => setStrategyId(e.target.value)}>
              {strategies.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}
            </select>
            <button type="button" className="action-btn" disabled={busy}
              onClick={() => void run(async () => {
                const bars = Array.from({ length: 80 }, (_, i) => {
                  const close = 100 + i * 0.5;
                  return {
                    symbol: "FIXTURE", timestamp: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
                    open: close - 0.2, high: close + 0.4, low: close - 0.4, close,
                    volume: 1_000_000,
                  };
                });
                const res = await runQuantBacktest(apiBaseUrl, bearerToken, {
                  workspaceId, strategyId, initialCash: 10000,
                  series: [{
                    symbol: "FIXTURE", source: "synthetic-deterministic-fixture-not-market-data",
                    fetchedAt: new Date().toISOString(), bars,
                  }],
                });
                const summary = `Simulated backtest (${res.environment}): final cash ${res.backtest.finalCash.toFixed(2)}, ` +
                  `total return ${String(res.backtest.report.totalReturn)}, trades ${String(res.backtest.report.tradeCount)}. ${res.note}`;
                setBacktestSummary(summary);
                return summary;
              })}>Run fixture backtest</button>
          </div>
          {backtestSummary && <p className="muted">{backtestSummary}</p>}

          <h3>Data bots &amp; experiments</h3>
          {bots.map((b) => (
            <div key={b.descriptor.id} className="status-row">
              <span className="status-chip">
                {b.descriptor.id}: {b.status} · delay: {b.descriptor.reportingDelay}
              </span>
            </div>
          ))}
          <p className="muted">
            Experiments: {experiments.length === 0
              ? "none registered yet."
              : experiments.map((e) => `${e.id} (${e.strategyId}${e.certified ? ", certified" : ""})`).join(" · ")}
          </p>

          <h3>Full-spec: upstream, brokers, desk, division, Qwen4</h3>
          <p className="muted">{fullSpecSummary ?? "not loaded"}</p>

          <h3>Emergency controls (owner-only)</h3>
          <div className="status-row">
            <input type="text" value={haltReason} onChange={(e) => setHaltReason(e.target.value)}
              aria-label="Halt reason" />
            <button type="button" className="nav-btn" disabled={busy || !haltReason.trim()}
              onClick={() => void run(async () => {
                await quantEmergencyAction(apiBaseUrl, bearerToken, "pause",
                  { workspaceId, reason: haltReason.trim() });
                await loadQuant(); return "Quant paused globally.";
              })}>Pause</button>
            <button type="button" className="nav-btn" disabled={busy || !haltReason.trim()}
              onClick={() => void run(async () => {
                await quantEmergencyAction(apiBaseUrl, bearerToken, "kill",
                  { workspaceId, reason: haltReason.trim() });
                await loadQuant();
                return "Kill switch engaged (halts orders; never liquidates automatically).";
              })}>Kill switch</button>
            <button type="button" className="nav-btn" disabled={busy}
              onClick={() => void run(async () => {
                await quantEmergencyAction(apiBaseUrl, bearerToken, "resume", { workspaceId });
                await loadQuant(); return "Quant resumed by owner.";
              })}>Resume (owner)</button>
          </div>
        </>
      )}
    </div>
  );
}
