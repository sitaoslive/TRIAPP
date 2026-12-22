import { Loadable, Records, Scoped, Screen, Section, T, Unavailable } from "@/components/tri";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Youtube({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const plans = useResource(`youtube:${workspaceId}`, (signal) => api.youtubePlans(workspaceId, { signal }));
  return (
    <Screen refreshing={plans.refreshing} onRefresh={plans.refresh}>
      <T variant="display">YouTube</T>
      <T variant="caption" className="mt-inline">Plans TRI has prepared for your channel. Nothing is uploaded without your approval.</T>
      <Section title="Production plans">
        <Loadable resource={plans} rows={3}>
          {({ plans: list }) => <Records records={list} limit={20} empty="No production plan yet. Ask APEX to plan a video." />}
        </Loadable>
      </Section>
      <Section title="Videos and channel results">
        <Unavailable
          ticket="BT-09"
          title="Uploaded videos, views and earnings"
          reason="This app can read production plans only. It has no confirmed server route for uploaded videos or channel results, so none are shown."
        />
      </Section>
    </Screen>
  );
}

export default function YoutubeScreen() {
  return <Scoped>{(workspaceId) => <Youtube workspaceId={workspaceId} />}</Scoped>;
}
