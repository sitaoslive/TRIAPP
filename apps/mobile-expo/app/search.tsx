import { tr } from "@/lib/tri/i18n";
import { useState } from "react";
import { View } from "react-native";

import { ActionButton, EmptyLine, Field, Links, Records, Scoped, Screen, Section, T } from "@/components/tri";
import { destinations } from "@/lib/tri/destinations";
import { describeError } from "@/lib/tri/errors";
import { humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);

function Search({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const { api } = useTri();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [groups, setGroups] = useState<{ name: string; records: Rec[] }[]>([]);
  const search = useAction((q: string) => api.search(workspaceId, q));
  const trimmed = query.trim();
  const places = trimmed.length < 2 ? [] : destinations.filter((d) => `${d.title} ${d.blurb}`.toLowerCase().includes(trimmed.toLowerCase()));

  const run = async () => {
    if (!trimmed) return;
    const result = await search.run(trimmed);
    if (!result) return;
    const found = isRecord(result.results)
      ? Object.entries(result.results)
          .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
          .map(([name, list]) => ({ name, records: list.filter(isRecord) }))
          .filter((group) => group.records.length > 0)
      : [];
    setGroups(found);
    setSearched(trimmed);
  };
  const problem = search.error ? describeError(search.error) : null;

  return (
    <Screen keyboard>
      <Field label={tr("Search {name}", { name: workspaceName })} value={query} onChangeText={setQuery} placeholder="A customer, prospect, funnel or goal" returnKeyType="search" autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => void run()} />
      <ActionButton label="Search" icon="magnifyingglass" className="mt-item" busy={search.busy} disabled={!trimmed} onPress={() => void run()} />
      {problem ? <T variant="caption" className="mt-stack text-destructive">{problem.title}. {problem.next}</T> : null}

      {places.length > 0 ? <Section title="In the app"><Links items={places} /></Section> : null}

      {searched !== null ? (
        groups.length === 0 ? (
          <View className="mt-group"><EmptyLine text={tr("The server found nothing for “{query}” among customers, prospects, funnels and goals.", { query: searched })} /></View>
        ) : (
          groups.map((group) => (
            <Section key={group.name} title={humanize(group.name)}>
              <Records records={group.records} limit={10} empty="" />
            </Section>
          ))
        )
      ) : null}
    </Screen>
  );
}

export default function SearchScreen() {
  return <Scoped>{(workspaceId, workspaceName) => <Search workspaceId={workspaceId} workspaceName={workspaceName} />}</Scoped>;
}
