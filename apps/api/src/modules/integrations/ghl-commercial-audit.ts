import type { GhlRestV2Adapter } from "./external-adapters.js";

type Inventory = Awaited<ReturnType<GhlRestV2Adapter["readCommercialInventory"]>>;
const FACTORY_STAGES = ["AI-01", "AI-02", "AI-03", "AI-04", "AI-05", "AI-06", "AI-07", "AI-08"] as const;
const CORE_PRODUCTS = ["TRINITY TO START", "TRINITY ACTION LAB", "TRINITY TELEGRAM SELLING ACADEMY"] as const;

/** Reconciles account identity and essential assets; never grants production authorization. */
export function auditGhlCommercialInventory(inventory: Inventory, expectedLocation: string) {
  const issues: string[] = [];
  if (!expectedLocation.trim() || inventory.locationId !== expectedLocation) issues.push("location_mismatch");
  if (!inventory.complete) issues.push("inventory_incomplete");
  for (const stage of FACTORY_STAGES) {
    const matches = inventory.workflows.filter(w => w.name.startsWith(`FACTORY | ${stage} `));
    if (matches.length !== 1) issues.push(`factory_workflow_${stage}_${matches.length}`);
    if (matches.some(w => w.status !== "draft")) issues.push(`factory_workflow_${stage}_not_draft`);
  }
  if (inventory.pipelines.filter(p => p.name === "FACTORY | Internal product R&D and launch governance").length !== 1) issues.push("factory_pipeline_missing_or_ambiguous");
  for (const name of CORE_PRODUCTS) if (inventory.products.filter(p => p.name.toUpperCase() === name).length !== 1) issues.push(`product_missing_or_ambiguous:${name}`);
  const canonical = (name: string) => name.toLowerCase().replace(/^trinity telegram\s*—\s*|^telegram\s*\|\s*|^trinity telegram\s+/g, "").replace(/^full launch lab$/, "launch lab").trim();
  const telegram = new Map<string, string[]>();
  for (const p of inventory.products.filter(p => /telegram/i.test(p.name))) {
    const key = canonical(p.name);
    telegram.set(key, [...(telegram.get(key) ?? []), p.id]);
  }
  for (const [key, ids] of telegram) if (ids.length > 1) issues.push(`telegram_duplicate_candidate:${key}`);
  if (!inventory.funnels.some(f => f.name === "TRINITY TO START — COMMERCIAL EXPERIENCE")) issues.push("core_funnel_missing");
  if (!inventory.funnels.some(f => /telegram/i.test(f.name))) issues.push("telegram_funnel_not_found");
  if (!inventory.funnels.some(f => /petwise/i.test(f.name))) issues.push("petwise_funnel_not_found");
  return { status: issues.length ? "blocked" : "inventory_matched", productionAuthorized: false, runtimeVerified: false, issues,
    counts: { workflows: inventory.workflows.length, drafts: inventory.workflows.filter(w => w.status === "draft").length, funnels: inventory.funnels.length, products: inventory.products.length, pipelines: inventory.pipelines.length } };
}

/** Reconcile owner-defined USD amounts. Unrecognized catalog items are not certified. */
export async function auditGhlCorePrices(adapter: GhlRestV2Adapter, inventory: Inventory) {
  const issues: string[] = [];
  const expected = [{name:"TRINITY TO START", cents:1300}, {name:"TRINITY ACTION LAB", cents:2900}];
  if (!inventory.complete || inventory.locationId !== adapter.getConfiguredLocationId()) return {status:"blocked", issues:["inventory_not_verified"], productsChecked:0, productionAuthorized:false};
  let productsChecked = 0;
  for (const target of expected) {
    const matches = inventory.products.filter(p => p.name.trim().toUpperCase() === target.name);
    if (matches.length !== 1) {issues.push(`price_product_missing_or_ambiguous:${target.name}`); continue;}
    const result = await adapter.readProductPrices(matches[0]!.id);
    productsChecked++;
    if (!result.complete) issues.push(`price_inventory_incomplete:${target.name}`);
    const matching = result.prices.filter(p => p.currency === "USD" && p.type === "one_time" && p.amountCents === target.cents);
    if (matching.length !== 1 || result.prices.length !== 1) issues.push(`price_mismatch_or_ambiguous:${target.name}`);
  }
  return {status:issues.length ? "blocked" : "core_prices_matched", issues, productsChecked, productionAuthorized:false};
}
