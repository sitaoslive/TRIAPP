import { View } from "react-native";

import { DataSheet, EmptyLine, Group, Loadable, Pill, Readout, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { humanize } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const usd = (value: number) => `$${value.toFixed(2)}`;

function Ventures({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const status = useResource(`venturesStatus:${workspaceId}`, (signal) => api.venturesStatus(workspaceId, { signal }));
  const pilots = useResource(`venturesPilots:${workspaceId}`, (signal) => api.venturesPilots(workspaceId, { signal }));

  return (
    <Screen refreshing={status.refreshing} onRefresh={() => { status.refresh(); pilots.refresh(); }}>
      <Loadable resource={status} rows={4}>
        {(s) => (
          <View>
            <T variant="display" accessibilityRole="header">{s.capability}</T>
            <Pill text={tr("Production: {state}", { state: s.productionStatus })} tone={s.productionStatus === "NO-GO" ? "warn" : "neutral"} className="mt-stack" />
            <T variant="caption" className="mt-stack">{s.honesty}</T>

            <View className="mt-group flex-row gap-stack">
              <Readout label="Verified revenue" value={usd(s.verifiedRevenueUsd)} />
              <Readout label="Daily spend budget" value={usd(s.dailySpendBudgetUsd)} />
            </View>

            <Section title="Safety switches">
              <Group>
                <Row title="Messages to outside contacts" status={s.outboundEnabled ? "On" : "Off"} tone={s.outboundEnabled ? "warn" : "neutral"} />
                <Row title="Publishing outside TRI" status={s.externalPublicationEnabled ? "On" : "Off"} tone={s.externalPublicationEnabled ? "warn" : "neutral"} />
                <Row title="CRM of record" value={s.authoritativeCrm.toUpperCase()} last />
              </Group>
            </Section>

            {Object.entries(s.registryCounts).map(([area, counts]) => (
              <Section key={area} title={humanize(area)} note="Counts reported by the server.">
                <DataSheet data={counts} />
              </Section>
            ))}
          </View>
        )}
      </Loadable>

      <Section title="Pilots" note="Sandbox runs only. A blocked step that is meant to be blocked counts as correct.">
        <Loadable resource={pilots} rows={3}>
          {(p) => p.pilots.length === 0 ? <EmptyLine text="The server lists no pilot." /> : (
            <View className="gap-item">
              {p.pilots.map((pilot) => (
                <Group key={pilot.id}>
                  <Row title={`${pilot.id} · ${pilot.name}`} status={pilot.passed ? "Passed" : "Did not pass"} tone={pilot.passed ? "good" : "bad"} detail={humanize(pilot.classification)} />
                  {pilot.steps.map((step) => (
                    <Row key={step.id} title={step.description} detail={step.evidence} status={step.status === "completed" ? "Completed" : "Blocked on purpose"} tone={step.status === "completed" ? "good" : "neutral"} />
                  ))}
                  <Row
                    title="Effects outside TRI"
                    detail={tr("Published: {a} · Sent: {b} · Spent: {c} · Network calls: {d}", {
                      a: tr(pilot.externalSideEffects.publication ? "Yes" : "No"), b: tr(pilot.externalSideEffects.outbound ? "Yes" : "No"),
                      c: usd(pilot.externalSideEffects.spendUsd), d: pilot.externalSideEffects.networkCalls,
                    })}
                    last={pilot.limitations.length === 0}
                  />
                  {pilot.limitations.map((limit, index) => <Row key={limit} title={limit} status="Limit" tone="neutral" last={index === pilot.limitations.length - 1} />)}
                </Group>
              ))}
            </View>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function VenturesScreen() {
  return <Scoped>{(workspaceId) => <Ventures workspaceId={workspaceId} />}</Scoped>;
}
