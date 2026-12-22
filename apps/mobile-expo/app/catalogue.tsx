import { router } from "expo-router";
import { View } from "react-native";

import { EmptyLine, Group, Loadable, Pill, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Catalogue({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const businesses = useResource(`businesses:${workspaceId}`, (signal) => api.businesses(workspaceId, { signal }));
  const types = useResource(`businessTypes:${workspaceId}`, (signal) => api.businessTypes(workspaceId, { signal }));
  const channels = useResource(`marketplaces:${workspaceId}`, (signal) => api.marketplaces(workspaceId, { signal }));
  const pilots = useResource(`pilotCatalogue:${workspaceId}`, (signal) => api.pilotCatalogue(workspaceId, { signal }));
  const agentic = useResource(`agenticCatalog:${workspaceId}`, (signal) => api.agenticCatalog(workspaceId, { signal }));
  const showroom = useResource(`showroom:${workspaceId}`, (signal) => api.showroomCatalog(workspaceId, { signal }));
  const all = [businesses, types, channels, pilots, agentic, showroom];

  return (
    <Screen refreshing={businesses.refreshing} onRefresh={() => all.forEach((r) => r.refresh())}>
      <T variant="display" accessibilityRole="header">What TRI can sell, and where</T>
      <T variant="caption" className="mt-inline">A channel counts as connected only when the server has verified it. Being on this list is not a claim of sales.</T>

      <Section title="Businesses">
        <Loadable resource={businesses} rows={3}>
          {({ businesses: list }) => list.length === 0 ? <EmptyLine text="No business has been set up in this workspace yet." /> : (
            <Group>
              {list.map((b, index) => (
                <Row key={b.id} title={b.name} detail={`${humanize(b.typeId)} · ${humanize(b.brandId.toLowerCase())}`} status={humanize(b.status)} value={b.priority} onPress={() => router.push(`/business/${b.id}`)} last={index === list.length - 1} />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Channels" note="Whether each marketplace can be reached by the server, or only by hand.">
        <Loadable resource={channels} rows={3}>
          {({ marketplaces }) => marketplaces.length === 0 ? <EmptyLine text="The server lists no marketplace." /> : (
            <View className="gap-item">
              {marketplaces.map(({ definition: d, connection, apiConnected }) => (
                <Group key={d.id}>
                  <Row
                    title={d.displayName} detail={d.setupInstructions}
                    status={apiConnected ? "Connected and verified" : d.manualOnly ? "By hand only" : connection ? humanize(connection.state) : "Not connected"}
                    tone={apiConnected ? "good" : "neutral"}
                  />
                  <Row title="The server can" detail={[
                    d.capabilities.apiListing && tr("create listings"), d.capabilities.apiOrdersRead && tr("read orders"), d.capabilities.apiPayoutsRead && tr("read payouts"),
                    d.capabilities.manualPublishing && tr("guide publishing by hand"), d.capabilities.reportImport && tr("import report files"),
                  ].filter(Boolean).join(", ") || tr("None")} />
                  <Row
                    title="Keys still missing on the server" last
                    detail={connection ? (connection.missingCredentialKeys.join(", ") || tr("None")) : (d.requiredCredentialKeys.join(", ") || tr("None needed"))}
                    value={connection?.lastVerifiedAt ? dateTime(connection.lastVerifiedAt) : undefined}
                  />
                </Group>
              ))}
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Kinds of business" note="P0 is launched first; P1 and P2 follow once earlier revenue is verified.">
        <Loadable resource={types} rows={4}>
          {(t) => (
            <View className="gap-item">
              {(["P0", "P1", "P2"] as const).map((priority) => {
                const mine = t.businessTypes.filter((b) => b.priority === priority);
                if (mine.length === 0) return null;
                return (
                  <Group key={priority}>
                    {mine.map((b, index) => <Row key={b.id} title={b.displayName} detail={b.description} value={priority} status={t.brands.find((x) => x.id === b.defaultBrand)?.displayName ?? b.defaultBrand} tone="neutral" last={index === mine.length - 1} />)}
                  </Group>
                );
              })}
              <Group>
                {t.brands.map((b, index) => <Row key={b.id} title={b.displayName} detail={b.focus} last={index === t.brands.length - 1} />)}
              </Group>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Sample product specifications">
        <Loadable resource={pilots} rows={2}>
          {(p) => (
            <View>
              <T variant="caption" className="mb-item">{p.honesty}</T>
              {p.pilots.length === 0 ? <EmptyLine text="The server lists no sample." /> : (
                <Group>
                  {p.pilots.map((pilot, index) => (
                    <Row
                      key={pilot.id} title={pilot.title} detail={tr("{kind} · {files} sample files · for {where}", { kind: humanize(pilot.kind), files: pilot.fixtureAssets.length, where: pilot.targetMarketplaces.join(", ") || tr("None") })}
                      status="Sample, not for publication" tone="neutral" value={tr("{price} planning price", { price: money(pilot.planningPriceMinor, pilot.currency) })} last={index === p.pilots.length - 1}
                    />
                  ))}
                </Group>
              )}
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Offers AI shopping agents can see" note="What the server publishes for other AI agents to find, quote or buy.">
        <Loadable resource={agentic} rows={2}>
          {({ catalog }) => catalog.offers.length === 0 ? <EmptyLine text="No offer is published for AI agents." /> : (
            <Group>
              {catalog.offers.map((offer, index) => (
                <Row
                  key={offer.stableId} title={offer.name} detail={`${offer.code} · ${offer.supportedActions.map(humanize).join(", ")}`} value={money(offer.priceCents, offer.currency)}
                  status={offer.availableForCheckout ? "Can be bought" : "Cannot be bought yet"} tone={offer.availableForCheckout ? "warn" : "neutral"} last={index === catalog.offers.length - 1}
                />
              ))}
            </Group>
          )}
        </Loadable>
        <Pill text="Read only" tone="neutral" className="mt-item" />
      </Section>

      <Section title="Design showroom" note="The furniture catalogue and palettes the server uses for room designs. Prices are shown as the server lists them.">
        <Loadable resource={showroom} rows={3}>
          {(sh) => (
            <View className="gap-item">
              <Group>
                <Row title="Catalogue in use" value={humanize(sh.brandPreset)} />
                <Row title="Rooms" detail={sh.rooms.join(", ") || tr("None")} />
                <Row title="Styles" detail={sh.styles.join(", ") || tr("None")} />
                <Row title="Concept levels" detail={sh.concepts.join(", ") || tr("None")} last />
              </Group>
              {sh.palettes.length > 0 ? (
                <Group>
                  {sh.palettes.map((palette, index) => (
                    <View key={palette.index} className={index === sh.palettes.length - 1 ? "px-inset py-item" : "border-b-hairline border-border px-inset py-item"} accessible accessibilityLabel={`${palette.name}. ${palette.description}`}>
                      <T variant="label">{palette.name}</T>
                      <T variant="caption" className="mt-[2px]">{palette.description}</T>
                      <View className="mt-stack flex-row gap-[6px]">
                        {palette.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((color) => <View key={color} className="h-[22px] flex-1 rounded-[4px] border-hairline border-border" style={{ backgroundColor: color }} />)}
                      </View>
                    </View>
                  ))}
                </Group>
              ) : null}
              {sh.catalog.length === 0 ? <EmptyLine text="The showroom catalogue is empty." /> : (
                <Group>
                  {sh.catalog.map((item, index) => (
                    <Row key={item.id} title={item.name} detail={`${item.sku} · ${item.category} · ${item.finish}`} value={`${item.price.toLocaleString("en-US")} ${item.currency}`} last={index === sh.catalog.length - 1} />
                  ))}
                </Group>
              )}
            </View>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function CatalogueScreen() {
  return <Scoped>{(workspaceId) => <Catalogue workspaceId={workspaceId} />}</Scoped>;
}
