import { router } from "expo-router";
import { View } from "react-native";

import { ActionButton, EmptyLine, Group, Loadable, Pill, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Quant({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const status = useResource(`quant:${workspaceId}:status`, (signal) => api.quantStatus(workspaceId, { signal }));
  const strategies = useResource(`quant:${workspaceId}:strategies`, (signal) => api.quantStrategies(workspaceId, { signal }));
  const bots = useResource(`quant:${workspaceId}:bots`, (signal) => api.quantBots(workspaceId, { signal }));
  const orders = useResource(`quant:${workspaceId}:orders`, (signal) => api.quantOrders(workspaceId, { signal }));
  const experiments = useResource(`quant:${workspaceId}:experiments`, (signal) => api.quantExperiments(workspaceId, { signal }));

  return (
    <Screen refreshing={status.refreshing} onRefresh={() => { status.refresh(); strategies.refresh(); bots.refresh(); orders.refresh(); experiments.refresh(); }}>
      <Loadable resource={status} rows={3}>
        {(s) => (
          <View>
            <Pill text={s.liveEnabled ? "Live trading on" : "Simulated only"} tone={s.liveEnabled ? "bad" : "neutral"} />
            <T variant="display" className="mt-stack">{s.liveEnabled ? "Real money can be traded" : "No real money is traded"}</T>
            <T variant="caption" className="mt-inline">{s.note}</T>
            <Section title="Status">
              <Group>
                <Row title="Mode" value={humanize(s.mode)} />
                <Row title="Simulated broker" value={humanize(s.broker.paper)} />
                <Row title="Live broker" value={humanize(s.broker.live)} />
                <Row title="Order routing" value={s.orderRoutingConfigured ? "Configured" : "Not configured"} last />
              </Group>
            </Section>
            <Section title="Halts in force">
              {s.halts.length === 0 ? <EmptyLine text="No pause or stop is in force." /> : (
                <Group>
                  {s.halts.map((h, index) => <Row key={`${h.scope}-${h.scopeId}`} title={`${humanize(h.scope)} ${h.scopeId === "*" ? "" : h.scopeId}`.trim()} detail={h.reason} status="halted" last={index === s.halts.length - 1} />)}
                </Group>
              )}
              <ActionButton label="Pause or stop trading" kind="quiet" icon="power" className="mt-item" onPress={() => router.push("/emergency")} />
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="Simulated orders">
        <Loadable resource={orders} rows={2}>{({ orders: list }) => <Records records={list} empty="No simulated order has been placed." />}</Loadable>
      </Section>

      <Section title="Strategies">
        <Loadable resource={strategies} rows={3}>
          {({ strategies: list }) =>
            list.length === 0 ? <EmptyLine text="No strategy is registered." /> : (
              <Group>{list.map((st, index) => <Row key={st.id} title={humanize(st.id)} detail={st.description} value={st.version} last={index === list.length - 1} />)}</Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Bots">
        <Loadable resource={bots} rows={2}>
          {({ bots: list }) =>
            list.length === 0 ? <EmptyLine text="No bot is registered." /> : (
              <Group>{list.map((b, index) => <Row key={b.descriptor.id} title={humanize(b.descriptor.id)} detail={b.descriptor.description} status={b.status} last={index === list.length - 1} />)}</Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Experiments">
        <Loadable resource={experiments} rows={1}>{({ experiments: list }) => <Records records={list} empty="No experiment has been run." />}</Loadable>
      </Section>
    </Screen>
  );
}

export default function QuantScreen() {
  return <Scoped>{(workspaceId) => <Quant workspaceId={workspaceId} />}</Scoped>;
}
