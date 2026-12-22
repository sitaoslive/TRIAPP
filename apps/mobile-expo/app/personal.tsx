import { router } from "expo-router";

import { Group, Loadable, Records, Row, Scoped, Screen, Section, T, Unavailable } from "@/components/tri";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

/** The owner's own side of TRI, kept apart from every business: no money figure from a business appears here. */
function Personal({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const goals = useResource(`goals:${workspaceId}`, (signal) => api.goals(workspaceId, { signal }));
  const ideas = useResource(`ideas:${workspaceId}`, (signal) => api.ideas(workspaceId, { signal }));
  const decisions = useResource(`decisions:${workspaceId}`, (signal) => api.decisions(workspaceId, { signal }));

  return (
    <Screen refreshing={goals.refreshing} onRefresh={() => { goals.refresh(); ideas.refresh(); decisions.refresh(); }}>
      <T variant="display">Personal HQ</T>
      <T variant="caption" className="mt-inline">Your goals, decisions and ideas. Kept apart from business data; nothing here is sent or bought without your approval.</T>

      <Section title="Life brain">
        <Group>
          <Row title="What TRI remembers" detail="See it, correct it or make TRI forget it" icon="brain.head.profile" onPress={() => router.push("/memory")} />
          <Row title="Weekly review" detail="Where things stand" icon="calendar" last onPress={() => router.push("/review")} />
        </Group>
      </Section>

      <Section title="Goals">
        <Loadable resource={goals} rows={1}>
          {({ goals: list }) => <Records records={list} empty="No goal has been recorded yet. Tell APEX what you are aiming for." />}
        </Loadable>
      </Section>

      <Section title="Decision journal">
        <Loadable resource={decisions} rows={2}>
          {({ decisions: list, followUpsDue }) => (
            <>
              <Records records={list} empty="No decision has been recorded yet." />
              {followUpsDue.length > 0 ? (
                <Section title="Follow-ups due"><Records records={followUpsDue} empty="" /></Section>
              ) : null}
            </>
          )}
        </Loadable>
      </Section>

      <Section title="Ideas" action={{ label: "Add in Studio", onPress: () => router.navigate("/studio") }}>
        <Loadable resource={ideas} rows={2}>
          {({ ideas: list }) => <Records records={list} empty="No idea has been saved yet." />}
        </Loadable>
      </Section>

      <Section title="Schedule and inbox">
        <Unavailable
          ticket="BT-15"
          title="Personal calendar, inbox and quiet hours"
          reason="This app has no confirmed server route for a personal calendar or inbox, so it shows none rather than inventing appointments."
          next="Connect them on the server with your consent; they then appear here with their last sync time."
        />
      </Section>
    </Screen>
  );
}

export default function PersonalScreen() {
  return <Scoped>{(workspaceId) => <Personal workspaceId={workspaceId} />}</Scoped>;
}
