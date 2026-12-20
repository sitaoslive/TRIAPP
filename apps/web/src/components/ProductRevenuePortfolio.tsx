"use client";

import { useState, type FormEvent } from "react";
import { fetchProductRevenuePortfolio, reconcileSharedRevenuePipeline, registerDraftRevenueProduct, type ProductRevenuePortfolioApiResponse } from "../lib/api-client";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

export function ProductRevenuePortfolio({ apiBaseUrl, workspaceId, bearerToken }: {
  apiBaseUrl: string; workspaceId: string; bearerToken: string;
}) {
  const [report, setReport] = useState<ProductRevenuePortfolioApiResponse["portfolio"] | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [pipelinePreview, setPipelinePreview] = useState<{ status: string; locationId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const configured = Boolean(workspaceId.trim() && bearerToken.trim());
  const refresh = async () => {
    setBusy(true); setMessage(""); setReport(null);
    try {
      setReport((await fetchProductRevenuePortfolio(apiBaseUrl, workspaceId.trim(), bearerToken.trim())).portfolio);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Unable to load product portfolio");
    } finally { setBusy(false); }
  };
  const reconcile = async (apply: boolean) => {
    setBusy(true); setMessage(""); setPipelinePreview(null);
    try {
      const result = await reconcileSharedRevenuePipeline(apiBaseUrl, workspaceId.trim(), bearerToken.trim(), apply);
      setPipelinePreview(result.pipeline);
      if (result.pipeline.status !== "would_create") {
        setReport((await fetchProductRevenuePortfolio(apiBaseUrl, workspaceId.trim(), bearerToken.trim())).portfolio);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Unable to verify GHL pipeline");
    } finally { setBusy(false); }
  };
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setMessage(""); setBusy(true);
    let created = false;
    try {
      const cents = Math.round(Number(price) * 100);
      await registerDraftRevenueProduct(apiBaseUrl, bearerToken.trim(), { workspaceId: workspaceId.trim(), code, name, priceCents: cents });
      created = true;
      setCode(""); setName(""); setPrice("");
      setReport((await fetchProductRevenuePortfolio(apiBaseUrl, workspaceId.trim(), bearerToken.trim())).portfolio);
      setMessage("Draft product registered. Checkout and live execution remain disabled.");
    } catch (err) {
      setReport(null);
      setMessage(`${created ? "Product registered, but refresh failed: " : ""}${err instanceof Error ? err.message : "Registration failed"}`);
    } finally { setBusy(false); }
  };
  return <section aria-label="Product revenue engine">
    <h2>Product revenue engine</h2>
    <p className="muted">Verified product contribution, shared commercial policy and launch blockers. Recommendations do not execute campaigns.</p>
    <button type="button" className="action-btn" disabled={!configured || busy} onClick={() => void refresh()}>Refresh verified portfolio</button>
    <div className="status-row">
      <button type="button" className="nav-btn" disabled={!configured || busy} onClick={() => void reconcile(false)}>Check shared GHL pipeline</button>
      {pipelinePreview && <span>GHL location {pipelinePreview.locationId}: {pipelinePreview.status.replaceAll("_", " ")}</span>}
      {pipelinePreview?.status === "would_create" && <button type="button" className="nav-btn" disabled={busy} onClick={() => void reconcile(true)}>Create shared pipeline in this location</button>}
    </div>
    <form onSubmit={(e) => void create(e)}>
      <div className="status-row">
        <input aria-label="Product code" placeholder="Product code" required value={code} onChange={e => setCode(e.target.value)} />
        <input aria-label="Product name" placeholder="Product name" required value={name} onChange={e => setName(e.target.value)} />
        <input aria-label="Product price in USD" placeholder="Price (USD)" type="number" min="0" step="0.01" required value={price} onChange={e => setPrice(e.target.value)} />
        <button className="nav-btn" type="submit" disabled={!configured || busy}>Register draft product</button>
      </div>
    </form>
    {message && <p role="status">{message}</p>}
    {report && <>
      <div className="status-row">
        <div className="status-chip">Commercial policy v{report.policy.version}</div>
        <div className="status-chip">Shared GHL pipeline: {report.sharedGhlPipeline.state.replaceAll("_", " ")}</div>
        <div className="status-chip">Workspace cap: {report.budget ? usd(report.budget.dailyCapCents) + "/day" : "Not configured"}</div>
        <div className="status-chip">Unallocated deductions: {usd(report.unallocatedDeductionsCents)}</div>
        <div className="status-chip">Unallocated receipts: {usd(report.unallocatedCollectedRevenueCents)}</div>
        <div className="status-chip">{report.halted ? "Emergency halt active" : "Live actions require approval"}</div>
      </div>
      {!report.products.length && <p>No products registered in this workspace.</p>}
      {report.products.map(product => <article key={product.productId} style={{ borderTop: "1px solid #333", padding: "12px 0" }}>
        <h3>{product.name} · {product.code}</h3>
        <div className="status-row">
          <div className="status-chip">Collected {usd(product.collectedRevenueCents)}</div>
          <div className="status-chip">Attributed deductions {usd(product.deductionsCents)}</div>
          <div className="status-chip">Contribution {usd(product.contributionCents)}</div>
          <div className="status-chip">Paid orders {product.paidOrders}</div>
          <div className="status-chip">GHL mapping: {product.ghl.state}</div>
        </div>
        <p>Recommendation: {product.recommendation.replaceAll("_", " ")}</p>
        <ul>{product.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>
      </article>)}
    </>}
  </section>;
}
