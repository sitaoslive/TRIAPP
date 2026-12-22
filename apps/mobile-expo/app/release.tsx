import { View } from "react-native";

import { EmptyLine, Group, Loadable, Meter, Pill, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { dateTime, humanize } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { releaseSummary } from "@/lib/tri/release";
import type { Tone } from "@/components/tri";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const TONE: Record<string, Tone> = { failed: "bad", externally_blocked: "warn", unverified: "neutral", live_verified: "good", physical_device_verified: "good" };

function Release({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const gate = useResource(`releaseGate:${workspaceId}`, (signal) => api.releaseGate(workspaceId, { signal }));
  const journeys = useResource(`journeys:${workspaceId}`, (signal) => api.integrityJourneys(workspaceId, { signal }));

  return (
    <Screen refreshing={gate.refreshing} onRefresh={() => { gate.refresh(); journeys.refresh(); }}>
      <Loadable resource={gate} rows={4}>
        {({ gate: g }) => (
          <View>
            <Pill text={g.approvedForProduction ? "Cleared for real work" : "Not cleared for real work"} tone={g.approvedForProduction ? "good" : "warn"} />
            <T variant="display" className="mt-stack" accessibilityRole="header">{g.approvedForProduction ? "The server passes its own release gate" : "The server holds itself back"}</T>
            <T variant="caption" className="mt-inline">{tr("The server's own judgement, worked out {when}. This app cannot change it.", { when: dateTime(g.evaluatedAt) })}</T>
            {g.blockingReasons.length > 0 ? (
              <Section title="What is holding it back">
                <Group>{g.blockingReasons.map((reason, index) => <Row key={reason} title={reason} last={index === g.blockingReasons.length - 1} />)}</Group>
              </Section>
            ) : null}
            <Section title="Gate checks">
              <Group>
                <Meter name="Checks passed" done={g.checks.filter((c) => c.passed).length} of={g.checks.length} />
                {g.checks.map((check, index) => <Row key={check.gateId} title={check.name} detail={check.detail} status={check.passed ? "Passed" : "Not passed"} tone={check.passed ? "good" : "warn"} last={index === g.checks.length - 1} />)}
              </Group>
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="Journeys" note="Each is one path through TRI, end to end, and how far it has been proven.">
        <Loadable resource={journeys} rows={5}>
          {({ journeys: list }) => {
            if (list.length === 0) return <EmptyLine text="The server has no journey on record." />;
            const sum = releaseSummary(list);
            return (
              <View>
                <Group className="mb-item">
                  <Meter name="Proven live or on a phone" done={sum.proven} of={sum.total} />
                  <Meter name="Proven in a sandbox or by reading the code" done={sum.rehearsed} of={sum.total} />
                  <Row title="Failed" value={String(sum.failed)} status={sum.failed > 0 ? "Needs attention" : undefined} tone="bad" />
                  <Row title="Blocked from outside" value={String(sum.blocked)} />
                  <Row title="Not checked yet" value={String(sum.unverified)} last />
                </Group>
                <Group>
                  {sum.ordered.map((j, index) => (
                    <Row key={j.journeyId} title={`${j.journeyId} · ${j.title}`} detail={j.blockerReason ?? j.verificationMethod} status={humanize(j.status)} tone={TONE[j.status] ?? "neutral"} last={index === sum.ordered.length - 1} />
                  ))}
                </Group>
              </View>
            );
          }}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function ReleaseScreen() {
  return <Scoped>{(workspaceId) => <Release workspaceId={workspaceId} />}</Scoped>;
}
