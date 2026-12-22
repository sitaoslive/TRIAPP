import { router } from "expo-router";
import { View } from "react-native";

import { EmptyLine, Fact, Group, Loadable, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, humanize, money } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Growth({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const status = useResource(`growth:${workspaceId}`, (signal) => api.growthStatus(workspaceId, { signal }));
  const pilots = useResource(`pilots:${workspaceId}`, (signal) => api.growthPilots(workspaceId, { signal }));
  const acquisition = useResource(`acquisition:${workspaceId}`, (signal) => api.acquisitionDashboard(workspaceId, { signal }));
  const prospects = useResource(`prospects:${workspaceId}`, (signal) => api.prospects(workspaceId, { signal }));

  return (
    <Screen refreshing={status.refreshing} onRefresh={() => { status.refresh(); pilots.refresh(); acquisition.refresh(); prospects.refresh(); }}>
      <Loadable resource={acquisition} rows={2}>
        {({ dashboard: d }) => (
          <View>
            <View className="flex-row gap-inset">
              <Fact label="Prospects" value={count(d.totalProspects)} source="Observed" />
              <Fact label="Top tier" value={count(d.tierAProspects)} source="Observed" />
              <Fact label="Referrals" value={count(d.totalReferrals)} source="Observed" />
            </View>
            <Section title="Unit economics">
              <Group>
                <Row title="Collected revenue" value={money(d.unitEconomics.verifiedCollectedRevenueCents)} detail="Verified" />
                <Row title="Net profit" value={money(d.unitEconomics.verifiedNetProfitCents)} detail="Verified" />
                <Row title="Cost to win a customer" value={money(d.unitEconomics.cacCents)} detail={humanize(d.unitEconomics.cacStatus)} />
                <Row title="Active subscriptions" value={count(d.unitEconomics.activeSubscriptionsCount)} />
                <Row title="Monthly recurring revenue" value={money(d.unitEconomics.activeMrrCents)} last />
              </Group>
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="How growth is allowed to run">
        <Loadable resource={status} rows={3}>
          {(s) => (
            <View>
              <Group>
                <Row title="Mode" value={humanize(s.automationMode)} />
                <Row title="Contacting people" value={s.outboundEnabled ? "On" : "Off"} />
                <Row title="Publishing outside TRI" value={s.externalPublicationEnabled ? "On" : "Off"} />
                <Row title="Daily spend limit" value={`$${s.dailySpendBudgetUsd}`} last />
              </Group>
              <T variant="caption" className="mt-stack">{s.honesty}</T>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Pilots">
        <Loadable resource={pilots} rows={2}>
          {({ pilots: list }) =>
            list.length === 0 ? <EmptyLine text="No growth pilot is defined on this server." /> : (
              <Group>
                {list.map((p, index) => (
                  <Row key={p.id} title={p.name} detail={p.honestLabel} status={p.passed ? "passed" : humanize(p.mode)} last={index === list.length - 1} />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Prospects">
        <Loadable resource={prospects} rows={2}>
          {({ prospects: list }) => list.length === 0 ? <EmptyLine text="No prospect has been found for this workspace yet." /> : (
            <Group>
              {list.map((p, index) => (
                <Row
                  key={p.id} title={p.businessName} detail={`${p.canonicalDomain} · ${p.country} · ${humanize(p.marketCategory)}`} value={`${p.qualificationTier} · ${Math.round(p.qualificationScore)}`}
                  status={p.suppressed ? "Do not contact" : humanize(p.stage)} tone={p.suppressed ? "bad" : "neutral"} onPress={() => router.push(`/prospect/${p.id}`)} last={index === list.length - 1}
                />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function GrowthScreen() {
  return <Scoped>{(workspaceId) => <Growth workspaceId={workspaceId} />}</Scoped>;
}
