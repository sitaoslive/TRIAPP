import { router } from "expo-router";
import { useMemo } from "react";

import { EmptyLine, Group, Loadable, MISSION_LABEL, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { parseEventStream } from "@/lib/tri/events";
import { dateTime, humanize } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { groupMissions, type Mission, missionProgress } from "@/lib/tri/studio/model";
import { useStudio } from "@/lib/tri/studio/useStudio";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function MissionGroup({ title, missions }: { title: string; missions: Mission[] }) {
  if (missions.length === 0) return null;
  return (
    <Section title={title}>
      <Group>
        {missions.map((mission, index) => {
          const progress = missionProgress(mission);
          return (
            <Row
              key={mission.id} title={mission.title}
              detail={tr("{agent} · {done} of {total} steps", { agent: mission.agent, done: progress.done, total: progress.total })}
              status={tr(MISSION_LABEL[mission.status].text)} tone={MISSION_LABEL[mission.status].tone}
              last={index === missions.length - 1}
              onPress={() => router.push({ pathname: "/mission/[id]", params: { id: mission.id } })}
            />
          );
        })}
      </Group>
    </Section>
  );
}

function Missions({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const studio = useStudio();
  const groups = groupMissions(studio.missions);
  const heartbeats = useResource(`heartbeats:${workspaceId}`, (signal) => api.heartbeats(workspaceId, { signal }));
  const stream = useResource(`events:${workspaceId}`, (signal) => api.eventSnapshot(workspaceId, { signal }));
  const resumable = useResource(`recoverable:${workspaceId}`, (signal) => api.recoverableSessions(workspaceId, { signal }));
  const sessions = useResource(`hermes:${workspaceId}`, (signal) => api.hermesSessions(workspaceId, { signal }));
  const serverMissions = useResource(`missions:${workspaceId}`, (signal) => api.missions(workspaceId, { signal }));
  const events = useMemo(() => (stream.data ? parseEventStream(stream.data).reverse() : []), [stream.data]);

  return (
    <Screen refreshing={stream.refreshing} onRefresh={() => { heartbeats.refresh(); stream.refresh(); sessions.refresh(); }}>
      <T variant="display">What TRI is doing</T>
      <T variant="caption" className="mt-inline">Only what the server reports. Nothing is shown as running unless a worker checked in during the last five minutes.</T>

      {studio.available ? (
        <>
          <MissionGroup title="Need you" missions={groups.needsYou} />
          <MissionGroup title="In progress" missions={groups.inProgress} />
          <MissionGroup title="Finished" missions={groups.finished} />
        </>
      ) : null}

      <Section title="Mission list" note="From the server (GET /v1/missions). Steps, agent and inspection evidence are not in this reply yet (ticket BT-02 remainder).">
        <Loadable resource={serverMissions} rows={2}>
          {({ missions: list }) => list.length === 0 ? <EmptyLine text="The server has no mission in this workspace yet." /> : (
            <Group>
              {list.map((mission, index) => (
                <Row
                  key={mission.id} title={mission.objective}
                  detail={tr("{priority} priority · created {when}", { priority: mission.priority, when: dateTime(mission.createdAt) })}
                  status={mission.status} tone={mission.status === "failed" || mission.status === "cancelled" ? "bad" : mission.status === "running" ? "accent" : "neutral"}
                  last={index === list.length - 1}
                  onPress={() => router.push({ pathname: "/mission/[id]", params: { id: mission.id } })}
                />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Workers reporting">
        <Loadable resource={heartbeats} rows={1}>
          {({ heartbeats: list }) => <Records records={list} empty="No worker has reported in during the last five minutes." />}
        </Loadable>
      </Section>

      <Section title="Recent events" note="Newest first, from the server's event log.">
        <Loadable resource={stream} rows={3}>
          {() =>
            events.length === 0 ? <EmptyLine text="No event has been recorded for this workspace yet." /> : (
              <Group>
                {events.slice(0, 12).map((event, index, all) => (
                  <Row
                    key={event.id} title={humanize(event.eventType)}
                    detail={[typeof event.payload.actionType === "string" ? humanize(event.payload.actionType) : null, dateTime(event.occurredAt)].filter(Boolean).join(" · ")}
                    last={index === all.length - 1}
                  />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Sessions that can be picked up again" note="Hermes sessions that were not closed. This app cannot resume one; APEX can.">
        <Loadable resource={resumable} rows={1}>
          {({ sessions: list }) => list.length === 0 ? <EmptyLine text="No session is waiting to be picked up." /> : (
            <Group>
              {list.map((session, index) => <Row key={session.id} title={humanize(session.agentRole)} detail={tr("{n} turns kept · last changed {when}", { n: session.turnsStored, when: dateTime(session.updatedAt) })} status={humanize(session.status)} tone="neutral" last={index === list.length - 1} />)}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Hermes sessions">
        <Loadable resource={sessions} rows={1}>
          {({ sessions: list }) => <Records records={list} empty="Hermes has no session in this workspace." />}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function MissionsScreen() {
  return <Scoped>{(workspaceId) => <Missions workspaceId={workspaceId} />}</Scoped>;
}
