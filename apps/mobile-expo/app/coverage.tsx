import { View } from "react-native";

import { EmptyLine, ErrorBlock, Group, Meter, Readout, ListRow, Row, Scoped, Screen, Section, Skeleton, StaleNote, T } from "@/components/tri";
import { actionMap } from "@/lib/tri/actionMap";
import { coverage } from "@/lib/tri/contract/coverage";
import { CONTRACT_SOURCE } from "@/lib/tri/contract/routes";
import { humanize } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { tickets } from "@/lib/tri/tickets";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const changing = actionMap.filter((a) => a.changesState && a.screens.length > 0);
const map = coverage();

function Coverage({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const capabilities = useResource(`capabilities:${workspaceId}`, (signal) => api.platformCapabilities(workspaceId, { signal }));
  const items = capabilities.data?.capabilities ?? [];

  return (
    <Screen
      refreshing={capabilities.refreshing} onRefresh={capabilities.refresh}
      list={{
        data: items,
        keyExtractor: (c) => c.capabilityId,
        empty: capabilities.data ? <EmptyLine text="The server lists no capability." /> : capabilities.error ? <ErrorBlock resource={capabilities} /> : <Skeleton rows={6} />,
        renderItem: (c, index) => (
          <ListRow index={index} count={items.length}>
            <Row title={humanize(c.capabilityId)} detail={c.blocker ?? `${humanize(c.domain)} · ${humanize(c.evidenceBasis)}`} status={c.lifecycle} last={index === items.length - 1} />
          </ListRow>
        ),
      }}
    >
      <T variant="display">What works, and what does not yet</T>
      <T variant="caption" className="mt-inline">Every button in the app either calls the TRI server or says plainly why it cannot.</T>

      <View className="mt-group flex-row gap-stack">
        <Readout label="Server routes" value={String(map.total)} />
        <Readout label="In this app" value={String(map.bound)} lit />
        <Readout label="Waiting" value={String(tickets.length)} />
      </View>
      <T variant="caption" className="mt-stack">{tr("Counted from the TRIAPP repository, version {version}.", { version: CONTRACT_SOURCE })}</T>

      <Section title="Server map" note="Each part of the TRIAPP server: how many of its routes this app uses.">
        <Group>
          {map.modules.map((m, index) => (
            <Meter key={m.module} name={humanize(m.module)} done={m.bound} of={m.total} last={index === map.modules.length - 1} />
          ))}
        </Group>
      </Section>

      <Section title="Actions that change something" note="What stands between your tap and the request.">
        <Group>
          {changing.map((a, index) => (
            <Row key={a.call} title={humanize(a.call)} detail={`${a.guard ? tr(a.guard) : ""}\n${a.method} ${a.path}`} last={index === changing.length - 1} />
          ))}
        </Group>
      </Section>

      <Section title="Waiting on work outside this app" note="Shown as not available wherever it would live. None of it is faked.">
        <Group>
          {tickets.map((t, index) => (
            <Row key={t.id} title={`${t.id} · ${tr(t.title)}`} detail={`${tr(t.area)} · ${tr(t.owner)}\n${tr(t.needs)}`} last={index === tickets.length - 1} />
          ))}
        </Group>
      </Section>

      <View className="mb-item mt-group">
        <T variant="caption" className="font-semi uppercase tracking-[1.4px] text-muted-foreground">What the server reports about itself</T>
        <View className="mt-stack"><StaleNote resource={capabilities} /></View>
      </View>
    </Screen>
  );
}

export default function CoverageScreen() {
  return <Scoped>{(workspaceId) => <Coverage workspaceId={workspaceId} />}</Scoped>;
}
