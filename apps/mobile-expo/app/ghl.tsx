import { tr } from "@/lib/tri/i18n";
import { View } from "react-native";

import { EmptyLine, ErrorBlock, ListRow, Loadable, Pill, Records, Row, Screen, Section, Skeleton, StaleNote, T, toneFor } from "@/components/tri";
import { humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

export default function GhlScreen() {
  const { api, workspace } = useTri();
  const workspaceId = workspace?.workspace.id;
  const capabilities = useResource("ghl", (signal) => api.ghlCapabilities({ signal }));
  const sync = useResource(workspaceId ? `ghl-sync:${workspaceId}` : null,
    (signal) => api.ghlSyncRecords(workspaceId!, { signal }));
  const items = capabilities.data?.capabilities ?? [];
  const bySupport = new Map<string, number>();
  for (const c of items) bySupport.set(c.support, (bySupport.get(c.support) ?? 0) + 1);
  return (
    <Screen
      refreshing={capabilities.refreshing} onRefresh={capabilities.refresh}
      list={{
        data: items,
        keyExtractor: (c) => c.capability,
        empty: capabilities.data ? <EmptyLine text="The server lists nothing for GoHighLevel." /> : capabilities.error ? <ErrorBlock resource={capabilities} /> : <Skeleton rows={6} />,
        renderItem: (c, index) => (
          <ListRow index={index} count={items.length}>
            <Row title={humanize(c.capability)} detail={`${c.notes}\n${tr("Source of truth: {source}", { source: c.sourceOfTruth === "ghl" ? "GoHighLevel" : humanize(c.sourceOfTruth) })}`} status={c.support} last={index === items.length - 1} />
          </ListRow>
        ),
      }}
    >
      <View className="mb-inset">
        <T variant="display">What TRI can do in your CRM</T>
        <T variant="caption" className="mt-inline">Each line says whether the GoHighLevel connection supports it and which side holds the true record.</T>
        <View className="mt-item"><StaleNote resource={capabilities} /></View>
        {bySupport.size > 0 ? (
          <View className="mt-stack flex-row flex-wrap gap-item">
            {[...bySupport].map(([support, n]) => <Pill key={support} text={`${humanize(support)} · ${n}`} tone={toneFor(support)} />)}
          </View>
        ) : null}
        <Section title="Sync records" note="What TRIAPP wrote and checked afterwards (GET /v1/ghl/sync-records). Live GoHighLevel state needs commissioned credentials.">
          <Loadable resource={sync} rows={2}>
            {({ records, honesty }) => (
              <>
                <Records records={records} limit={20} empty="Nothing has been synced to GoHighLevel yet." />
                <T variant="caption" className="mt-stack">{honesty}</T>
              </>
            )}
          </Loadable>
        </Section>
      </View>
    </Screen>
  );
}
