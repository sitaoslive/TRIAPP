import { View } from "react-native";

import { EmptyLine, Fact, Group, Loadable, Pill, Row, Scoped, Screen, Section } from "@/components/tri";
import { count, humanize, money, percent } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Optimizer({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const models = useResource(`models:${workspaceId}`, (signal) => api.modelReadiness(workspaceId, { signal }));
  const routing = useResource(`routing:${workspaceId}`, (signal) => api.routingDashboard(workspaceId, { signal }));
  const providers = useResource("providers", (signal) => api.providersHealth({ signal }));

  return (
    <Screen refreshing={models.refreshing} onRefresh={() => { models.refresh(); routing.refresh(); providers.refresh(); }}>
      <Loadable resource={routing} rows={2}>
        {({ dashboard }) => (
          <View>
            <View className="flex-row gap-inset">
              <Fact label="Estimated spend" value={money(dashboard.totalEstimatedCostCents)} source="Estimated" />
              <Fact label="Answered from cache" value={dashboard.totalDecisions === 0 ? "UNKNOWN" : percent(dashboard.cacheHitRate)} source="Observed" />
            </View>
            <View className="mt-inset flex-row gap-inset">
              <Fact label="Decisions" value={count(dashboard.totalDecisions)} source="Observed" />
              <Fact label="Free calls" value={count(dashboard.freeModelCalls)} source="Observed" />
              <Fact label="Paid calls" value={count(dashboard.paidModelCalls)} source="Observed" />
            </View>
          </View>
        )}
      </Loadable>

      <Section title="Providers">
        <Loadable resource={providers} rows={3}>
          {({ providers: map }) => {
            const entries = Object.entries(map);
            return entries.length === 0 ? <EmptyLine text="The server lists no model provider." /> : (
              <Group>
                {entries.map(([name, p], index) => (
                  <Row
                    key={name} title={humanize(name)} detail={p.reason}
                    status={!p.configured ? "not configured" : p.healthy === undefined ? "configured" : p.healthy ? "healthy" : "unhealthy"}
                    last={index === entries.length - 1}
                  />
                ))}
              </Group>
            );
          }}
        </Loadable>
      </Section>

      <Section title="Models TRI may use">
        <Loadable resource={models} rows={4}>
          {({ readiness }) => (
            <View>
              <Pill text={humanize(readiness.status)} tone="neutral" className="mb-item" />
              {readiness.models.length === 0 ? <EmptyLine text="No model is ready on this server. Model providers need credentials first." /> : (
                <Group>
                  {readiness.models.map((m, index, all) => (
                    <Row
                      key={`${m.provider}-${m.modelId}`} title={m.modelId} detail={`${humanize(m.provider)} · ${humanize(m.tier)}`}
                      value={m.verifiedFree ? "Free" : `≤ ${money(m.maxCostCentsPerCall)}`} last={index === all.length - 1}
                    />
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

export default function OptimizerScreen() {
  return <Scoped>{(workspaceId) => <Optimizer workspaceId={workspaceId} />}</Scoped>;
}
