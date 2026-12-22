import { tr } from "@/lib/tri/i18n";
import { useState } from "react";
import { View } from "react-native";

import { SegmentedControl } from "@/components/native";
import { DetailSheet, EmptyLine, ErrorBlock, ListRow, Row, Scoped, Screen, Skeleton, StaleNote } from "@/components/tri";
import { humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

type Filter = "all" | "unread";

function Inbox({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const [filter, setFilter] = useState<Filter>("all");
  const inbox = useResource(`inbox:${workspaceId}:${filter}`, (signal) => api.inbox(workspaceId, filter === "unread", { signal }));
  const items = inbox.data?.conversations ?? [];
  const [open, setOpen] = useState<(typeof items)[number] | null>(null);

  return (
    <>
      <Screen
        refreshing={inbox.refreshing} onRefresh={inbox.refresh}
        list={{
          data: items,
          keyExtractor: (c) => c.id,
          empty: inbox.data
            ? <EmptyLine text={filter === "unread" ? "Nothing unread." : "No conversation yet. Messages appear here once a channel such as email or WhatsApp is connected to the server."} />
            : inbox.error ? <ErrorBlock resource={inbox} /> : <Skeleton rows={4} />,
          renderItem: (c, index) => (
            <ListRow index={index} count={items.length}>
              <Row
                title={c.latestMessage} detail={`${humanize(c.channel)} · ${humanize(c.intent)}`}
                status={c.unread ? "Unread" : c.urgency} tone={c.unread ? "accent" : undefined}
                last={index === items.length - 1} onPress={() => setOpen(c)}
              />
            </ListRow>
          ),
        }}
      >
        <View className="mb-inset">
          <SegmentedControl<Filter> options={[{ label: tr("All"), value: "all" }, { label: tr("Unread"), value: "unread" }]} value={filter} onChange={setFilter} />
          <View className="mt-item"><StaleNote resource={inbox} /></View>
        </View>
      </Screen>
      <DetailSheet
        title="Conversation"
        record={open ? { message: open.latestMessage, channel: open.channel, customer: open.customerId, intent: open.intent, urgency: open.urgency, handledBy: open.assignedAgentId, unread: open.unread } : null}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

export default function InboxScreen() {
  return <Scoped>{(workspaceId) => <Inbox workspaceId={workspaceId} />}</Scoped>;
}
