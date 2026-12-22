import { router } from "expo-router";
import { View } from "react-native";

import { EmptyLine, Evidence, Group, Loadable, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { humanize, money } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Revenue({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const { api } = useTri();
  const overview = useResource(`revenue:${workspaceId}`, (signal) => api.revenueOverview(workspaceId, { signal }));
  const offers = useResource(`offers:${workspaceId}`, (signal) => api.offers(workspaceId, { signal }));
  const opportunities = useResource(`opportunities:${workspaceId}`, (signal) => api.opportunities(workspaceId, { signal }));

  return (
    <Screen refreshing={overview.refreshing} onRefresh={() => { overview.refresh(); offers.refresh(); opportunities.refresh(); }}>
      <Loadable resource={overview} rows={4}>
        {(o) => (
          <View>
            <T variant="caption" className="uppercase tracking-[1px]">Verified revenue</T>
            <T variant="display" className="mt-inline text-[48px] leading-[56px]" adjustsFontSizeToFit numberOfLines={1}>{money(o.verifiedRevenueCents)}</T>
            <Evidence basis="Verified" source="Revenue ledger" workspace={workspaceName} />
            <T variant="caption" className="mt-stack">{o.honesty}</T>

            <Section title="Businesses">
              {o.businesses.length === 0 ? <EmptyLine text="No business has been set up in this workspace. Ask APEX to start one." /> : (
                <Group>
                  {o.businesses.map((b, index) => (
                    <Row key={b.id} title={b.name} detail={`${humanize(b.typeId)} · ${humanize(b.automationMode)}`} status={b.status} last={index === o.businesses.length - 1} onPress={() => router.push({ pathname: "/business/[id]", params: { id: b.id } })} />
                  ))}
                </Group>
              )}
            </Section>

            {o.outstandingRoyalties.length > 0 ? (
              <Section title="Royalties owed to you">
                <Group>
                  {o.outstandingRoyalties.map((r, index) => (
                    <Row key={r.currency} title={r.currency} value={money(r.outstandingMinor, r.currency)} last={index === o.outstandingRoyalties.length - 1} />
                  ))}
                </Group>
              </Section>
            ) : null}

            <Section title="Marketplaces">
              {o.marketplaces.length === 0 ? <EmptyLine text="The server lists no marketplace." /> : (
                <Group>
                  {o.marketplaces.map((m, index) => (
                    <Row key={m.definition.id} title={m.definition.displayName} detail={m.connection ? undefined : m.definition.setupInstructions} status={m.connection?.state ?? "not connected"} last={index === o.marketplaces.length - 1} />
                  ))}
                </Group>
              )}
            </Section>

            {o.pendingApprovals.length > 0 ? (
              <Section title="Waiting for your decision" action={{ label: "Approvals", onPress: () => router.push("/approvals") }}>
                <Group>
                  {o.pendingApprovals.map((a, index) => (
                    <Row key={a.id} title={a.summary} detail={humanize(a.actionType)} last={index === o.pendingApprovals.length - 1} onPress={() => router.push("/approvals")} />
                  ))}
                </Group>
              </Section>
            ) : null}
          </View>
        )}
      </Loadable>

      <Section title="Offers">
        <Loadable resource={offers} rows={2}>{({ offers: list }) => <Records records={list} empty="No offer has been created in this workspace." />}</Loadable>
      </Section>
      <Section title="Opportunities">
        <Loadable resource={opportunities} rows={2}>{({ opportunities: list }) => <Records records={list} empty="No opportunity has been recorded in this workspace." />}</Loadable>
      </Section>
    </Screen>
  );
}

export default function RevenueScreen() {
  return <Scoped>{(workspaceId, workspaceName) => <Revenue workspaceId={workspaceId} workspaceName={workspaceName} />}</Scoped>;
}
