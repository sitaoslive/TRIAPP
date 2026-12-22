import { tr } from "@/lib/tri/i18n";
import { View } from "react-native";

import { EmptyLine, Fact, Group, Loadable, Pill, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, dateTime, humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Health({ workspaceId }: { workspaceId: string }) {
  const { api, baseUrl } = useTri();
  const ready = useResource("health:ready", (signal) => api.healthReady({ signal }));
  const live = useResource("health:live", (signal) => api.healthLive({ signal }));
  const integrations = useResource("integrations", (signal) => api.integrations({ signal }));
  const integrity = useResource(`integrity:${workspaceId}`, (signal) => api.integrity(workspaceId, { signal }));

  return (
    <Screen refreshing={ready.refreshing} onRefresh={() => { ready.refresh(); live.refresh(); integrations.refresh(); integrity.refresh(); }}>
      <Loadable resource={ready} rows={1}>
        {(r) => (
          <View>
            <Pill text={r.status === "ok" || r.status === "ready" ? "Server ready" : humanize(r.status)} tone={r.status === "ok" || r.status === "ready" ? "good" : "bad"} />
            <T variant="display" className="mt-stack">{r.status === "ok" || r.status === "ready" ? "The server is answering" : "The server reports a problem"}</T>
            <T variant="caption" className="mt-inline">{baseUrl ?? "No server is connected to this build."}</T>
            {r.checks ? <T variant="caption" className="mt-inline">{tr("Database: {status} ({engine})", { status: humanize(r.checks.database.status), engine: r.checks.database.engine })}</T> : null}
            {live.data ? <T variant="caption" className="mt-inline">{live.data.service} version {live.data.version}</T> : null}
          </View>
        )}
      </Loadable>

      <Section title="Release gate" note="Whether this server may be used for real, paid work.">
        <Loadable resource={integrity} rows={3}>
          {({ dashboard }) => (
            <View>
              <Group>
                <Row
                  title={dashboard.releaseGate.approvedForProduction ? "Approved for production" : "Not approved for production"}
                  detail={tr("Checked {when}", { when: dateTime(dashboard.releaseGate.evaluatedAt) })}
                  status={dashboard.releaseGate.approvedForProduction ? "approved" : "blocked"}
                />
                {dashboard.releaseGate.checks.map((check, index, all) => (
                  <Row key={check.gateId} title={check.name} detail={check.detail} status={check.passed ? "passed" : "failed"} last={index === all.length - 1} />
                ))}
              </Group>
              <View className="mt-inset flex-row gap-inset">
                <Fact label="Journeys" value={count(dashboard.journeySummary.total)} source="Tracked" />
                <Fact label="Live verified" value={count(dashboard.journeySummary.liveVerified)} source="Verified" />
                <Fact label="Blocked" value={count(dashboard.journeySummary.externallyBlocked)} source="Outside TRI" />
              </View>
              <View className="mt-inset flex-row gap-inset">
                <Fact label="Sandbox only" value={count(dashboard.journeySummary.sandboxVerified)} source="Verified" />
                <Fact label="Failed" value={count(dashboard.journeySummary.failed)} source="Verified" />
                <Fact label="Open repairs" value={count(dashboard.openRepairIncidents)} source="Incidents" />
              </View>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Connected services" note="Configured means credentials are present, not that the service was verified.">
        <Loadable resource={integrations} rows={4}>
          {({ integrations: list }) =>
            list.length === 0 ? <EmptyLine text="The server lists no connected service." /> : (
              <Group>
                {list.map((item, index) => (
                  <Row key={item.id} title={humanize(item.id)} detail={item.detail} status={item.configured ? item.healthState : "not configured"} last={index === list.length - 1} />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Latest checks">
        <Loadable resource={integrity} rows={2}>
          {({ dashboard }) =>
            dashboard.latestProbes.length === 0 ? <EmptyLine text="No health check has been recorded yet." /> : (
              <Group>
                {dashboard.latestProbes.map((probe, index, all) => (
                  <Row key={`${probe.component}-${probe.checkedAt}`} title={humanize(probe.component)} detail={`${probe.latencyMs} ms · ${dateTime(probe.checkedAt)}`} status={probe.healthState} last={index === all.length - 1} />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function HealthScreen() {
  return <Scoped>{(workspaceId) => <Health workspaceId={workspaceId} />}</Scoped>;
}
