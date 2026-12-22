import { tr } from "@/lib/tri/i18n";
import { View } from "react-native";

import { EmptyLine, ErrorBlock, ListRow, Pill, Row, Screen, Skeleton, StaleNote, T, toneFor, Unavailable } from "@/components/tri";
import { humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

export default function GhlScreen() {
  const { api } = useTri();
  const capabilities = useResource("ghl", (signal) => api.ghlCapabilities({ signal }));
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
        <View className="mt-inset">
          <Unavailable
            ticket="BT-11"
            title="Contacts, pipelines and sync results"
            reason="The server can write a record to GoHighLevel and check it afterwards, but it has no route to list what was synced, so this app cannot show those records."
            next="Add a read route for synced records to the server."
          />
        </View>
      </View>
    </Screen>
  );
}
