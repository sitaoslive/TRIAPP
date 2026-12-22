/**
 * What is being sold and how, in the owner's words, worked out only from what the server lists: its offers, its
 * digital products and bundles, its print packages, its businesses and its marketplaces. Nothing here says a thing
 * is on sale to buyers: the storefront reading stores no live store page URL and checkout is at most
 * configured, never live-verified (ticket BT-20), so the strongest state is what the server itself records.
 */
export type SaleState = "active" | "ready" | "draft" | "blocked" | "off";

export interface SellingItem {
  id: string;
  kind: "offer" | "product" | "bundle" | "book";
  name: string;
  description: string | null;
  /** Null when the server gave no usable price. */
  priceMinor: number | null;
  currency: string;
  state: SaleState;
  /** The server's own marker that this is a sample, not a real product. */
  sample: boolean;
  business: { id: string; name: string } | null;
  /** What the buyer gets, as the server lists it. */
  includes: string[];
  /** One plain sentence on how this is sold. */
  how: string; howParams?: Record<string, number>;
  route: string;
}
export interface SellingChannel { id: string; name: string; connected: boolean; byHand: boolean; state: string }
export interface SellingView {
  items: SellingItem[]; channels: SellingChannel[];
  /** Readings that did not arrive, in plain words. */
  missing: string[];
}

export interface SellingReadings {
  offers: { id: string; name: string; category: string; activePriceCents: number; turnaroundDays: number; deliverables: string[]; active: boolean }[] | null;
  products: { id: string; businessId: string; name: string; description: string; status: string; basePriceMinor: number; currency: string; isSample: boolean; variants: { name: string }[]; files: { role: string; isPreview: boolean }[] }[] | null;
  bundles: { id: string; businessId: string; name: string; componentProductIds: string[]; priceMinor: number; currency: string; status: string; isSample: boolean }[] | null;
  packages: { projectId: string; metadata: { title: string; subtitle: string; listPriceMinor: number; currency: string }; specs: { pageCount: number }; preflight: { passed: boolean } }[] | null;
  businesses: { id: string; name: string }[] | null;
  marketplaces: { definition: { id: string; displayName: string; manualOnly: boolean }; connection: { state: string } | null; apiConnected: boolean }[] | null;
}

export const STATE_WORD: Record<SaleState, string> = {
  active: "Switched on", ready: "Ready", draft: "Still being prepared", blocked: "Failed its checks", off: "Switched off",
};
export const KIND_WORD: Record<SellingItem["kind"], string> = { offer: "Service or offer", product: "Digital product", bundle: "Bundle", book: "Printed book" };

const ORDER: Record<SaleState, number> = { active: 0, ready: 1, blocked: 2, draft: 3, off: 4 };
const price = (value: number): number | null => (Number.isFinite(value) ? value : null);
const productState = (status: string): SaleState => (status === "publish_ready" ? "ready" : status === "archived" ? "off" : "draft");

export function sellingView(r: SellingReadings): SellingView {
  const business = (id: string) => r.businesses?.find((b) => b.id === id) ?? null;
  const items: SellingItem[] = [];
  for (const o of r.offers ?? []) {
    items.push({
      id: `offer:${o.id}`, kind: "offer", name: o.name, description: null, priceMinor: price(o.activePriceCents), currency: "USD",
      state: o.active ? "active" : "off", sample: false, business: null, includes: o.deliverables,
      how: o.turnaroundDays > 0 ? "An offer, delivered within {n} days of an order." : "An offer, delivered on order.", howParams: { n: o.turnaroundDays }, route: "/revenue",
    });
  }
  for (const p of r.products ?? []) {
    const previews = p.files.filter((f) => f.isPreview).length;
    const files = p.files.length - previews;
    items.push({
      id: `product:${p.id}`, kind: "product", name: p.name, description: p.description || null, priceMinor: price(p.basePriceMinor), currency: p.currency,
      state: productState(p.status), sample: p.isSample, business: business(p.businessId),
      includes: [
        ...(files > 0 ? [files === 1 ? "1 file to download" : `${files} files to download`] : []),
        ...(previews > 0 ? [previews === 1 ? "1 preview file" : `${previews} preview files`] : []),
        ...p.variants.map((v) => `Version: ${v.name}`),
      ],
      how: "A digital download. It is listed for sale only after you approve it.", route: "/products",
    });
  }
  for (const b of r.bundles ?? []) {
    items.push({
      id: `bundle:${b.id}`, kind: "bundle", name: b.name, description: null, priceMinor: price(b.priceMinor), currency: b.currency,
      state: productState(b.status), sample: b.isSample, business: business(b.businessId),
      includes: [b.componentProductIds.length === 1 ? "1 product together" : `${b.componentProductIds.length} products together`],
      how: "Several digital products sold together at one price.", route: "/products",
    });
  }
  for (const k of r.packages ?? []) {
    items.push({
      id: `book:${k.projectId}`, kind: "book", name: k.metadata.title, description: k.metadata.subtitle || null, priceMinor: price(k.metadata.listPriceMinor), currency: k.metadata.currency,
      state: k.preflight.passed ? "ready" : "blocked", sample: false, business: null, includes: [`${k.specs.pageCount} pages`],
      how: "A printed book for Amazon. You upload it by hand; TRI never publishes it for you.", route: "/products",
    });
  }
  items.sort((x, y) => ORDER[x.state] - ORDER[y.state] || x.name.localeCompare(y.name));
  const channels = (r.marketplaces ?? []).map((m) => ({
    id: m.definition.id, name: m.definition.displayName, connected: m.apiConnected, byHand: m.definition.manualOnly, state: m.connection?.state ?? "not connected",
  }));
  const missing = [
    ...(r.offers === null ? ["Offers"] : []), ...(r.products === null ? ["Digital products"] : []),
    ...(r.packages === null ? ["Print packages"] : []), ...(r.marketplaces === null ? ["Places to sell"] : []),
  ];
  return { items, channels, missing };
}

/** One sentence for the top of the screen, counted from the items themselves. Null until at least one list arrived. */
export function sellingSummary(view: SellingView): { title: string; params: Record<string, number> } | null {
  if (view.missing.length === 4) return null;
  const on = view.items.filter((i) => i.state === "active").length;
  const ready = view.items.filter((i) => i.state === "ready").length;
  const connected = view.channels.filter((c) => c.connected).length;
  if (view.items.length === 0) return { title: "TRIAPP lists nothing to sell yet.", params: {} };
  return {
    title: "{total} things prepared: {on} switched on, {ready} ready, {rest} not ready. {connected} of {places} places to sell are connected.",
    params: { total: view.items.length, on, ready, rest: view.items.length - on - ready, connected, places: view.channels.length },
  };
}
