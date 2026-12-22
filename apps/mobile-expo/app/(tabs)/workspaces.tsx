import { useState } from "react";
import { View } from "react-native";

import { ActionButton, EmptyLine, ErrorBlock, Fact, Field, Group, Links, Loadable, Row, Screen, Section, Skeleton, T } from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { destinationsIn } from "@/lib/tri/destinations";
import { describeError } from "@/lib/tri/errors";
import { humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useResource } from "@/lib/tri/useResource";
import { slugFromName } from "@/lib/tri/slug";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";

/** The businesses the server lists for this workspace. Each keeps its own figures; nothing is added together here. */
function Portfolio({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const overview = useResource(`revenue:${workspaceId}`, (signal) => api.revenueOverview(workspaceId, { signal }));
  return (
    <Section title="Portfolio" note="From the server's revenue overview for the workspace in use.">
      <Loadable resource={overview} rows={3}>
        {(o) => (
          <View>
            <View className="mb-inset flex-row gap-inset">
              <Fact label="Verified revenue" value={money(o.verifiedRevenueCents)} source="Verified" />
              <Fact label="Businesses" value={String(o.businesses.length)} source="Listed" />
            </View>
            {o.businesses.length === 0 ? (
              <EmptyLine text="The server lists no business in this workspace yet." />
            ) : (
              <Group>
                {o.businesses.map((b, index) => (
                  <Row
                    key={b.id} title={b.name}
                    detail={tr("{type} · runs {mode}", { type: humanize(b.typeId), mode: humanize(b.automationMode).toLowerCase() })}
                    status={b.status} last={index === o.businesses.length - 1}
                  />
                ))}
              </Group>
            )}
            <T variant="caption" className="mt-stack">{o.honesty}</T>
          </View>
        )}
      </Loadable>
    </Section>
  );
}

export default function WorkspacesScreen() {
  const { api, workspaces, workspacesError, reloadWorkspaces, workspace, selectWorkspace } = useTri();
  const toast = useToast();
  const [name, setName] = useState("");
  const create = useAction((label: string, slug: string) => api.createWorkspace(label, slug));
  const slug = slugFromName(name);
  const nameProblem = name.trim().length > 0 && slug.length < 3 ? "Use at least three letters or numbers." : null;

  const add = async () => {
    const label = name.trim();
    const created = await create.run(label, slug);
    if (!created) return;
    setName("");
    reloadWorkspaces();
    selectWorkspace(created.workspace.id);
    toast.show({ message: tr("{name} created", { name: created.workspace.name }), symbol: "checkmark.circle" });
  };
  const problem = create.error ? describeError(create.error) : null;

  return (
    <Screen tab title="Businesses" subtitle="Each business keeps its own figures. Everything TRI shows and does belongs to one workspace at a time." keyboard onRefresh={reloadWorkspaces} refreshing={false}>
      {workspace ? <Portfolio workspaceId={workspace.workspace.id} /> : null}

      <Section title="Your workspaces">
        {workspaces === null ? (
          workspacesError ? <ErrorBlock resource={{ error: workspacesError, refresh: reloadWorkspaces, refreshing: false }} /> : <Skeleton rows={2} />
        ) : workspaces.length === 0 ? (
          <EmptyLine text="The server lists no workspace for this account yet. Create the first one below." />
        ) : (
          <Group>
            {workspaces.map((entry, index) => {
              const current = entry.workspace.id === workspace?.workspace.id;
              return (
                <Row
                  key={entry.workspace.id}
                  title={entry.workspace.name}
                  detail={`${humanize(entry.role)} · ${entry.workspace.slug}`}
                  status={current ? "In use" : undefined}
                  tone="accent"
                  last={index === workspaces.length - 1}
                  onPress={current ? undefined : () => { selectWorkspace(entry.workspace.id); toast.show({ message: tr("Now in {name}", { name: entry.workspace.name }) }); }}
                />
              );
            })}
          </Group>
        )}
      </Section>

      <Section title="Business">
        <Links items={destinationsIn("business")} />
      </Section>

      <Section title="Personal">
        <Links items={[...destinationsIn("personal"), ...destinationsIn("intelligence")]} />
      </Section>

      <Section title="New workspace" note="Created on the TRI server and recorded in its audit log.">
        <Field label="Name" value={name} onChangeText={setName} placeholder="For example, Trinity Studio" autoCapitalize="words" returnKeyType="done" problem={nameProblem} />
        {slug.length >= 3 ? <T variant="caption" className="mt-stack">{tr("Server address name: {slug}", { slug })}</T> : null}
        {problem ? (
          <T variant="caption" className="mt-stack text-destructive">{tr(problem.title)}. {tr(problem.next)}</T>
        ) : null}
        <ActionButton label="Create workspace" className="mt-item" busy={create.busy} disabled={slug.length < 3} onPress={() => void add()} />
      </Section>
    </Screen>
  );
}
