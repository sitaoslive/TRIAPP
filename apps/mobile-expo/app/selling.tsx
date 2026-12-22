import { router } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";

import { ActionButton, EmptyLine, Fact, Pill, Scoped, Screen, Skeleton, T, type Tone, Unavailable } from "@/components/tri";
import { money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { KIND_WORD, type SaleState, type SellingChannel, type SellingItem, sellingSummary, sellingView, STATE_WORD } from "@/lib/tri/selling";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const TONE: Record<SaleState, Tone> = { active: "good", ready: "accent", draft: "neutral", blocked: "bad", off: "neutral" };
type Line =
  | { kind: "item"; key: string; item: SellingItem }
  | { kind: "heading"; key: string; title: string; note: string }
  | { kind: "channel"; key: string; channel: SellingChannel }
  | { kind: "note"; key: string; text: string }
  | { kind: "preview"; key: string };

/** One thing for sale, laid out the way a buyer would meet it: what it is, what it costs, what they get. */
function ItemCard({ item }: { item: SellingItem }) {
  return (
    <View className="mb-item overflow-hidden rounded-card border-hairline border-border bg-card px-inset py-inset">
      <View className="flex-row flex-wrap gap-stack">
        <Pill text={STATE_WORD[item.state]} tone={TONE[item.state]} />
        <Pill text={KIND_WORD[item.kind]} />
        {item.sample ? <Pill text="Sample, not a real product" tone="warn" /> : null}
      </View>
      <T variant="heading" className="mt-stack">{item.name}</T>
      {item.business ? <T variant="caption" className="mt-inline">{tr("Sold by {business}", { business: item.business.name })}</T> : null}
      {item.description ? <T variant="body" className="mt-stack">{item.description}</T> : null}
      <View className="mt-item flex-row items-baseline justify-between gap-item">
        <T variant="caption" className="flex-1">Price</T>
        <T variant="figure">{item.priceMinor === null ? tr("Not given") : money(item.priceMinor, item.currency)}</T>
      </View>
      {item.includes.length > 0 ? (
        <View className="mt-item">
          <T variant="caption" className="font-semi text-foreground">What the buyer gets</T>
          {item.includes.map((line) => <T key={line} variant="caption" className="mt-inline">{line}</T>)}
        </View>
      ) : null}
      <View className="mt-item">
        <T variant="caption" className="font-semi text-foreground">How it is sold</T>
        <T variant="caption" className="mt-inline">{tr(item.how, item.howParams)}</T>
      </View>
      <ActionButton label="Open the full record" kind="quiet" className="mt-item" accessibilityLabel={`${tr("Open the full record")}: ${item.name}`} onPress={() => router.push(item.route as never)} />
    </View>
  );
}

function Selling({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const offers = useResource(`offers:${workspaceId}`, (signal) => api.offers(workspaceId, { signal }));
  const products = useResource(`products:${workspaceId}`, (signal) => api.products(workspaceId, { signal }));
  const packages = useResource(`kdp-packages:${workspaceId}`, (signal) => api.kdpPackages(workspaceId, { signal }));
  const businesses = useResource(`businesses:${workspaceId}`, (signal) => api.businesses(workspaceId, { signal }));
  const channels = useResource(`marketplaces:${workspaceId}`, (signal) => api.marketplaces(workspaceId, { signal }));
  const all = [offers, products, packages, businesses, channels];
  // Until every list has answered or failed, nothing is called missing: a list still on its way is not a missing one.
  const waiting = all.some((r) => r.data === null && !r.error);

  const view = useMemo(() => sellingView({
    offers: offers.data?.offers ?? null, products: products.data?.products ?? null, bundles: products.data?.bundles ?? null,
    packages: packages.data?.packages ?? null, businesses: businesses.data?.businesses ?? null, marketplaces: channels.data?.marketplaces ?? null,
  }), [offers.data, products.data, packages.data, businesses.data, channels.data]);
  const summary = waiting ? null : sellingSummary(view);

  const lines = useMemo<Line[]>(() => waiting ? [] : [
    ...view.items.map((item): Line => ({ kind: "item", key: item.id, item })),
    ...(view.items.length === 0 && view.missing.length < 4 ? [{ kind: "note", key: "none", text: "TRIAPP lists nothing to sell in this workspace yet. Ask APEX to prepare an offer." } as Line] : []),
    ...view.missing.map((name): Line => ({ kind: "note", key: `missing-${name}`, text: tr("Not available: {name}. The server did not send this list, so it is left out rather than guessed.", { name: tr(name) }) })),
    { kind: "heading", key: "places", title: "Where it is sold", note: "The places TRIAPP can sell through, and whether each is connected." },
    ...view.channels.map((channel): Line => ({ kind: "channel", key: channel.id, channel })),
    ...(view.channels.length === 0 ? [{ kind: "note", key: "no-places", text: "TRIAPP lists no place to sell." } as Line] : []),
    { kind: "heading", key: "see", title: "What the buyer sees", note: "Pictures, covers and the live store page." },
    { kind: "preview", key: "preview" },
  ], [view, waiting]);

  return (
    <Screen
      refreshing={all.some((r) => r.refreshing)} onRefresh={() => all.forEach((r) => r.refresh())}
      list={{
        data: lines, keyExtractor: (line) => line.key, empty: <Skeleton rows={4} />,
        renderItem: (line) => line.kind === "item" ? <ItemCard item={line.item} />
          : line.kind === "heading" ? (
            <View className="mb-item mt-group">
              <View className="flex-row items-center gap-stack"><View className="h-[14px] w-[2px] bg-primary" /><T variant="caption" className="flex-1 font-semi uppercase tracking-[1.4px] text-foreground" accessibilityRole="header">{line.title}</T></View>
              <T variant="caption" className="mt-inline">{line.note}</T>
            </View>
          ) : line.kind === "channel" ? (
            <View className="mb-item rounded-card border-hairline border-border bg-card px-inset py-item">
              <View className="flex-row items-center gap-item">
                <T variant="label" className="flex-1">{line.channel.name}</T>
                <Pill text={line.channel.connected ? "Connected" : "Not connected"} tone={line.channel.connected ? "good" : "neutral"} />
              </View>
              <T variant="caption" className="mt-inline">{line.channel.byHand ? "Listings here are placed by hand. TRI prepares the files; you upload them." : line.channel.connected ? "TRI can work with this place directly, after your approval." : "Nothing can be sold here until it is connected."}</T>
            </View>
          ) : line.kind === "note" ? <View className="mb-item"><EmptyLine text={line.text} /></View>
          : (
            <Unavailable
              ticket="BT-20" title="Pictures and store pages"
              reason="The storefront reading now lists preview assets and checkout state, but no live store page address is stored and preview files are token-only until object storage is commissioned. So this screen shows the facts of each item, not the page a buyer sees."
              next="Commission object storage and record the live store address, then verify checkout."
            />
          ),
      }}
    >
      <T variant="display" accessibilityRole="header">What we sell</T>
      <T variant="caption" className="mt-inline">Everything TRIAPP has prepared to sell, what it costs, what the buyer gets and where it is sold. Nothing goes on sale without your approval.</T>
      {summary ? (
        <View className="mb-inset mt-group">
          <T variant="quote">{tr(summary.title, summary.params)}</T>
          <View className="mt-inset flex-row gap-inset">
            <Fact label="Switched on" value={String(view.items.filter((i) => i.state === "active").length)} source="Observed" />
            <Fact label="Ready" value={String(view.items.filter((i) => i.state === "ready").length)} source="Observed" />
            <Fact label="Places" value={channels.data ? `${view.channels.filter((c) => c.connected).length} / ${view.channels.length}` : "UNKNOWN"} source="Observed" />
          </View>
        </View>
      ) : <View className="mb-inset" />}
    </Screen>
  );
}

export default function SellingScreen() {
  return <Scoped>{(workspaceId) => <Selling workspaceId={workspaceId} />}</Scoped>;
}
