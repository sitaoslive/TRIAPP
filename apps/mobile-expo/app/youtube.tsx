import { Group, Loadable, Records, Row, Scoped, Screen, Section, T, Unavailable } from "@/components/tri";
import { humanize } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Youtube({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const plans = useResource(`youtube:${workspaceId}`, (signal) => api.youtubePlans(workspaceId, { signal }));
  const status = useResource(`youtube-status:${workspaceId}`, (signal) => api.youtubeStatus(workspaceId, { signal }));
  const shorts = useResource(`youtube-shorts:${workspaceId}`, (signal) => api.youtubeShorts(workspaceId, { signal }));
  return (
    <Screen refreshing={plans.refreshing} onRefresh={() => { plans.refresh(); status.refresh(); shorts.refresh(); }}>
      <T variant="display">YouTube</T>
      <T variant="caption" className="mt-inline">Plans TRI has prepared for your channel. Nothing is uploaded without your approval.</T>
      <Section title="Production plans">
        <Loadable resource={plans} rows={3}>
          {({ plans: list }) => <Records records={list} limit={20} empty="No production plan yet. Ask APEX to plan a video." />}
        </Loadable>
      </Section>
      <Section title="Channel connection" note="Read back from the server (GET /v1/youtube/status).">
        <Loadable resource={status} rows={1}>
          {(st) => (
            <Group>
              <Row title="Channel" detail={st.note} status={humanize(st.state)} tone="warn" />
              <Row title="Production plans" value={String(st.plansCount)} last />
            </Group>
          )}
        </Loadable>
      </Section>
      <Section title="Shorts" note="Scheduled Shorts on the server. None is uploaded without YouTube OAuth.">
        <Loadable resource={shorts} rows={2}>
          {({ shorts: list, honesty }) => (
            <>
              <Records records={list} limit={20} empty="No Short is scheduled yet." />
              <T variant="caption" className="mt-stack">{honesty}</T>
            </>
          )}
        </Loadable>
      </Section>
      <Section title="Videos and channel results">
        <Unavailable
          ticket="BT-09"
          title="Uploaded videos, views and earnings"
          reason="Channel status and scheduled Shorts are shown above, but no YouTube OAuth is commissioned: the server reports no connected channel and null uploads and metrics, so no result is shown or claimed."
          next="Commission YouTube OAuth on the server, then verify the channel read-back."
        />
      </Section>
    </Screen>
  );
}

export default function YoutubeScreen() {
  return <Scoped>{(workspaceId) => <Youtube workspaceId={workspaceId} />}</Scoped>;
}
