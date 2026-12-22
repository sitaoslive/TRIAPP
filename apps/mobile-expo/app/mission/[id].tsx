import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { ActionButton, EmptyLine, Group, Loadable, MISSION_LABEL, Pill, Row, Screen, Section, STEP_LABEL, T } from "@/components/tri";
import { useResource } from "@/lib/tri/useResource";
import { shortHash } from "@/lib/tri/approvals";
import { dateTime, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { describeError } from "@/lib/tri/errors";
import { missionOutcome, missionProgress, missionSummaryRequest } from "@/lib/tri/studio/model";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";
import { useStudio } from "@/lib/tri/studio/useStudio";

const OUTCOME = {
  open: null,
  verified: "Finished and independently checked.",
  unverified: "Finished, but not independently checked. Treat the result as unverified.",
  failed: "This did not succeed. Nothing from it should be used.",
} as const;

export default function MissionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { available, missions } = useStudio();
  const mission = missions.find((m) => m.id === id);
  const { api, workspace, language, demo } = useTri();
  const [summary, setSummary] = useState<string | null>(null);
  const ask = useAction(async () => {
    if (!mission || !workspace) return;
    const answer = await api.advise(workspace.workspace.id, missionSummaryRequest(mission, language), language);
    setSummary(answer.result.summary);
  });

  const serverMission = useResource(
    workspace ? `mission:${workspace.workspace.id}:${id}` : null,
    (signal) => api.missionDetail(workspace!.workspace.id, id, { signal }),
  );
  if (!available) {
    // BT-02 bound 2026-12-22: detail carries steps, traces, agents, model cost and
    // inspections. Steps are only jobs whose payload names this mission, and cost is
    // model usage for this mission only; there is still no artifact hash (BT-02).
    return (
      <Screen refreshing={serverMission.refreshing} onRefresh={serverMission.refresh}>
        <Section title="Mission detail" note="From the server (GET /v1/missions/detail).">
          <Loadable resource={serverMission} rows={2}>
            {(detail) => (
              <>
                <Group>
                  <Row title={detail.mission.objective} detail={tr("{priority} priority · created {when}", { priority: detail.mission.priority, when: dateTime(detail.mission.createdAt) })} status={detail.mission.status} last />
                </Group>
                <Section title="Steps">
                  {detail.steps.length === 0 ? <EmptyLine text="No step is recorded for this mission yet." /> : (
                    <Group>
                      {detail.steps.map((step, index) => (
                        <Row
                          key={step.id} title={step.kind}
                          detail={[step.agentId, step.lastError].filter(Boolean).join(" · ") || undefined}
                          status={step.status} last={index === detail.steps.length - 1}
                        />
                      ))}
                    </Group>
                  )}
                </Section>
                <Section title="Agents">
                  {detail.agents.length === 0 ? <EmptyLine text="No agent session is recorded for this mission yet." /> : (
                    <Group>
                      {detail.agents.map((agent, index) => (
                        <Row key={agent.sessionId} title={agent.agentRole} status={agent.status} last={index === detail.agents.length - 1} />
                      ))}
                    </Group>
                  )}
                </Section>
                <Section title="Result and proof">
                  <Group>
                    <Row title="Cost so far" value={detail.cost ? money(detail.cost.modelCostCents) : tr("Not reported")} detail={detail.cost?.basis} />
                    <Row
                      title="Independent inspection"
                      value={detail.inspections.length === 0 ? tr("Not done") : tr(detail.inspections[0]!.passed ? "Passed" : "Did not pass")}
                      detail={detail.inspections[0]?.evidenceSummary}
                      last={detail.traces.length === 0}
                    />
                    {detail.traces.map((trace, index) => (
                      <Row
                        key={trace.id} title={trace.capabilityId}
                        detail={tr("{agent} · {when}", { agent: trace.agentId, when: dateTime(trace.recordedAt) })}
                        status={trace.status} last={index === detail.traces.length - 1}
                      />
                    ))}
                  </Group>
                </Section>
              </>
            )}
          </Loadable>
        </Section>
      </Screen>
    );
  }
  if (!mission) return <Screen><EmptyLine text="This mission is no longer listed." /></Screen>;

  const status = MISSION_LABEL[mission.status];
  const progress = missionProgress(mission);
  const outcome = OUTCOME[missionOutcome(mission)];

  return (
    <Screen>
      <T variant="display" accessibilityRole="header">{mission.title}</T>
      <Pill text={status.text} tone={status.tone} className="mt-stack" />
      <T variant="caption" className="mt-stack">
        {tr("{agent} · started {when} · {done} of {total} steps done", { agent: mission.agent, when: dateTime(mission.startedAt), done: progress.done, total: progress.total })}
      </T>

      {mission.blockedReason ? (
        <View className="mt-group rounded-card border-hairline border-destructive px-inset py-inset">
          <T variant="caption" className="font-semi uppercase tracking-[1px] text-destructive">Why it is stopped</T>
          <T variant="body" className="mt-stack">{mission.blockedReason}</T>
        </View>
      ) : null}
      {mission.status === "waiting_approval" ? (
        <ActionButton label="Open approvals" className="mt-group" onPress={() => router.push("/approvals")} />
      ) : null}

      {mission.description ? <T variant="body" className="mt-group">{mission.description}</T> : null}

      <Section title="Summary by APEX" note="Sends this mission's title, status and description to the AI model your TRI server uses. Advice only: nothing is executed.">
        {summary ? (
          <View>
            <T variant="quote">{summary}</T>
            <T variant="caption" className="mt-stack">{demo ? "Demo mode: APEX is not connected, so this is not a real summary." : "Written by APEX from the three fields above. Not checked against the server's records."}</T>
          </View>
        ) : null}
        {ask.error ? <T variant="caption" className="mb-item text-destructive">{`${tr(describeError(ask.error).title)}. ${tr(describeError(ask.error).next)}`}</T> : null}
        <ActionButton label={summary ? "Ask again" : "Ask APEX for a summary"} kind="quiet" busy={ask.busy} className={summary ? "mt-item" : undefined} onPress={() => void ask.run()} />
      </Section>

      <Section title="Steps">
        <Group>
          {mission.steps.map((step, index) => (
            <Row key={step.title} title={step.title} status={tr(STEP_LABEL[step.status].text)} tone={STEP_LABEL[step.status].tone} last={index === mission.steps.length - 1} />
          ))}
        </Group>
      </Section>

      <Section title="Result and proof">
        <Group>
          <Row title="Cost so far" value={money(mission.costCents)} />
          <Row title="File produced" value={shortHash(mission.artifactHash) ?? tr("None")} />
          <Row title="Independent inspection" value={mission.inspection ? tr(mission.inspection === "passed" ? "Passed" : "Did not pass") : tr("Not done")} />
          <Row title="Finished" value={mission.finishedAt ? dateTime(mission.finishedAt) : tr("Not yet")} last />
        </Group>
        {outcome ? <T variant="caption" className="mt-item text-foreground">{outcome}</T> : null}
      </Section>
    </Screen>
  );
}
