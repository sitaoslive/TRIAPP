import { router } from "expo-router";
import { View } from "react-native";

import { ActionButton, Group, Links, Loadable, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { destinationsIn } from "@/lib/tri/destinations";
import { count, dateTime } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { type Language, useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Control({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const approvals = useResource(`approvals:${workspaceId}:pending`, (signal) => api.approvals(workspaceId, "pending", { signal }));
  const integrity = useResource(`integrity:${workspaceId}`, (signal) => api.integrity(workspaceId, { signal }));
  const posture = useResource(`posture:${workspaceId}`, (signal) => api.securityPosture(workspaceId, { signal }));

  return (
    <Screen
      tab title="Control" subtitle="Nothing paid or external runs without you."
      refreshing={approvals.refreshing}
      onRefresh={() => { approvals.refresh(); integrity.refresh(); posture.refresh(); }}
    >
      <View className="mt-group">
        <Loadable resource={approvals} rows={1}>
          {({ approvals: list }) => (
            <View>
              <T variant="caption" className="uppercase tracking-[1px]">Waiting for your decision</T>
              <T variant="display" className="mt-inline text-[56px] leading-[64px]">{count(list.length)}</T>
              <ActionButton
                label={list.length === 0 ? "Review past decisions" : "Review approvals"}
                kind={list.length === 0 ? "quiet" : "primary"} icon="checkmark.circle" className="mt-item"
                onPress={() => router.push("/approvals")}
              />
            </View>
          )}
        </Loadable>
      </View>

      <Section title="Safeguards">
        <Group>
          <Loadable resource={integrity} rows={1}>
            {({ dashboard }) => (
              <Row
                title="Release gate"
                detail={dashboard.releaseGate.approvedForProduction
                  ? tr("Passed · checked {when}", { when: dateTime(dashboard.releaseGate.evaluatedAt) })
                  : tr("Blocking reasons: {n} · checked {when}", { n: dashboard.releaseGate.blockingReasons.length, when: dateTime(dashboard.releaseGate.evaluatedAt) })}
                status={dashboard.releaseGate.approvedForProduction ? "approved" : "blocked"}
                onPress={() => router.push("/health")}
              />
            )}
          </Loadable>
          <Loadable resource={posture} rows={1}>
            {({ posture: p }) => (
              <Row
                title="Security findings"
                detail={tr("Audited {when}", { when: dateTime(p.auditedAt) })}
                value={count(p.findings.length)}
                onPress={() => router.push("/security")}
              />
            )}
          </Loadable>
          <Row title="Emergency controls" detail="Pause this workspace, trading or skills" icon="power" last onPress={() => router.push("/emergency")} />
        </Group>
      </Section>

      <Section title="Operations">
        <Links items={destinationsIn("control").filter((d) => d.route !== "/approvals" && d.route !== "/emergency")} />
      </Section>
    </Screen>
  );
}

export default function ControlScreen() {
  return <Scoped tab title="Control">{(workspaceId) => <Control workspaceId={workspaceId} />}</Scoped>;
}
