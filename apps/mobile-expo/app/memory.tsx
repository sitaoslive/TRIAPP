import { tr } from "@/lib/tri/i18n";
import { useState } from "react";
import { View } from "react-native";

import {
  ActionButton, ConfirmSheet, DetailSheet, EmptyLine, ErrorBlock, Field, Group, ListRow, Loadable, Records, Row, Scoped, Screen, Section,
  Skeleton, StaleNote, T,
} from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { describeError } from "@/lib/tri/errors";
import { dateTime, humanize, percent } from "@/lib/tri/format";
import { invalidate } from "@/lib/tri/resourceCache";
import type { TMemoryRecord } from "@/lib/tri/schemas";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";
import { useResource } from "@/lib/tri/useResource";

function Memory({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const toast = useToast();
  const memory = useResource(`memory:${workspaceId}`, (signal) => api.memory(workspaceId, { signal }));
  const conflicts = useResource(`memory-conflicts:${workspaceId}`, (signal) => api.memoryConflicts(workspaceId, { signal }));
  const [query, setQuery] = useState("");
  const explain = useAction((q: string) => api.memoryExplain(workspaceId, q));
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof api.memoryExplain>>["explanation"] | null>(null);
  const [open, setOpen] = useState<TMemoryRecord | null>(null);
  const [forgetting, setForgetting] = useState<TMemoryRecord | null>(null);
  const forget = useAction((memoryId: string) => api.memoryForget(workspaceId, memoryId));
  const items = memory.data?.records ?? [];

  const ask = async () => {
    const result = await explain.run(query.trim());
    if (result) setAnswer(result.explanation);
  };
  const confirmForget = async () => {
    if (!forgetting) return;
    if ((await forget.run(forgetting.id)) === null) return;
    setForgetting(null);
    invalidate(`memory:${workspaceId}`);
    toast.show({ message: tr("Forgotten"), symbol: "trash" });
  };
  const problem = explain.error ? describeError(explain.error) : null;

  return (
    <>
      <Screen
        keyboard refreshing={memory.refreshing} onRefresh={() => { memory.refresh(); conflicts.refresh(); }}
        list={{
          data: items,
          keyExtractor: (r) => r.id,
          empty: memory.data ? <EmptyLine text="TRI has not remembered anything in this workspace yet. Tell APEX something worth keeping." /> : memory.error ? <ErrorBlock resource={memory} /> : <Skeleton rows={4} />,
          renderItem: (r, index) => (
            <ListRow index={index} count={items.length}>
              <Row title={r.content} detail={`${humanize(r.category)} · ${humanize(r.provenance)} · ${dateTime(r.createdAt)}`} last={index === items.length - 1} onPress={() => setOpen(r)} />
            </ListRow>
          ),
        }}
      >
        <T variant="display">What TRI remembers</T>
        <T variant="caption" className="mt-inline">Every memory says where it came from. You can make TRI forget any of them.</T>

        <Section title="Ask why">
          <Field label="What do you want explained?" value={query} onChangeText={setQuery} placeholder="For example, my pricing rules" returnKeyType="search" onSubmitEditing={() => { if (query.trim()) void ask(); }} />
          {problem ? <T variant="caption" className="mt-stack text-destructive">{problem.title}. {problem.next}</T> : null}
          <ActionButton label="Explain" kind="quiet" className="mt-item" busy={explain.busy} disabled={!query.trim()} onPress={() => void ask()} />
          {answer ? (
            <View className="mt-item">
              <T variant="body">{answer.explanationSummary}</T>
              {answer.matchedRecords.length > 0 ? (
                <Group className="mt-item">
                  {answer.matchedRecords.map((m, index) => (
                    <Row key={m.id} title={m.content} detail={`${humanize(m.provenance)} · ${percent(m.confidence)} sure`} last={index === answer.matchedRecords.length - 1} />
                  ))}
                </Group>
              ) : null}
            </View>
          ) : null}
        </Section>

        <Section title="Memories that disagree">
          <Loadable resource={conflicts} rows={1}>{({ conflicts: list }) => <Records records={list} empty="No two memories contradict each other." />}</Loadable>
        </Section>

        <View className="mb-item mt-group">
          <T variant="caption" className="font-semi uppercase tracking-[1.4px] text-muted-foreground">Everything remembered</T>
          <View className="mt-stack"><StaleNote resource={memory} /></View>
        </View>
      </Screen>

      <DetailSheet
        title="Memory"
        record={open ? {
          content: open.content, category: open.category, kind: open.epistemicType, cameFrom: open.provenance,
          confidence: percent(open.confidence), sensitivity: open.sensitivity, remembered: dateTime(open.createdAt),
        } : null}
        onClose={() => setOpen(null)}
      >
        <ActionButton label="Forget this" kind="danger" icon="trash" onPress={() => { const target = open; setOpen(null); forget.reset(); setForgetting(target); }} />
      </DetailSheet>
      <ConfirmSheet
        visible={forgetting !== null}
        title="Forget this?"
        consequence={forgetting ? tr("TRI will stop using “{content}”. This cannot be undone from the app.", { content: forgetting.content }) : ""}
        confirmLabel="Forget" danger busy={forget.busy} error={forget.error}
        onConfirm={() => void confirmForget()}
        onClose={() => setForgetting(null)}
      />
    </>
  );
}

export default function MemoryScreen() {
  return <Scoped>{(workspaceId) => <Memory workspaceId={workspaceId} />}</Scoped>;
}
