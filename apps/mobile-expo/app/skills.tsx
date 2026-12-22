import { tr } from "@/lib/tri/i18n";
import { useState } from "react";
import { View } from "react-native";

import { ActionButton, DetailSheet, EmptyLine, Fact, Field, Group, Loadable, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { describeError } from "@/lib/tri/errors";
import { count, humanize } from "@/lib/tri/format";
import { invalidate } from "@/lib/tri/resourceCache";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";
import { useResource } from "@/lib/tri/useResource";

function Skills({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const dashboard = useResource(`skills:${workspaceId}`, (signal) => api.skillDashboard(workspaceId, { signal }));
  const templates = useResource("skill-templates", (signal) => api.skillTemplates({ signal }));
  const workflows = useResource("workflows", (signal) => api.workflowCatalog({ signal }));
  const schedules = useResource("schedules", (signal) => api.scheduleCatalog({ signal }));
  const [request, setRequest] = useState("");
  const [department, setDepartment] = useState("operations");
  const [built, setBuilt] = useState<Record<string, unknown> | null>(null);
  const teach = useAction(() => api.teachSkill(workspaceId, request.trim(), department.trim()));
  const send = async () => {
    const result = await teach.run();
    if (!result) return;
    setBuilt(result);
    setRequest("");
    invalidate(`skills:${workspaceId}`);
  };
  const problem = teach.error ? describeError(teach.error) : null;

  return (
    <>
      <Screen keyboard refreshing={dashboard.refreshing} onRefresh={() => { dashboard.refresh(); templates.refresh(); workflows.refresh(); schedules.refresh(); }}>
        <Loadable resource={dashboard} rows={2}>
          {({ dashboard: d }) => (
            <View>
              <View className="flex-row gap-inset">
                <Fact label="Active skills" value={count(d.activeSkills)} source="Skill Factory" />
                <Fact label="Certified" value={count(d.certifiedSkills)} source="Skill Factory" />
                <Fact label="Packages" value={count(d.totalSkillPackages)} source="Skill Factory" />
              </View>
              <View className="mt-inset flex-row gap-inset">
                <Fact label="Minutes saved a month" value={count(d.estimatedMonthlyMinutesSaved)} source="Estimated" />
                <Fact label="Test runs" value={count(d.evaluationRuns)} source="Observed" />
              </View>
            </View>
          )}
        </Loadable>

        <Section title="Teach TRI a skill" note="TRI drafts the skill. It stays off until it passes its tests and you switch it on.">
          <Field label="What should TRI learn to do?" value={request} onChangeText={setRequest} placeholder="For example, summarise new leads every morning" multiline />
          <Field label="Area of the business" className="mt-item" value={department} onChangeText={setDepartment} autoCapitalize="none" />
          {problem ? <T variant="caption" className="mt-stack text-destructive">{problem.title}. {problem.next}</T> : null}
          <ActionButton label="Draft this skill" className="mt-item" busy={teach.busy} disabled={!request.trim() || !department.trim()} onPress={() => void send()} />
        </Section>

        <Section title="Templates">
          <Loadable resource={templates} rows={3}>
            {({ templates: list }) =>
              list.length === 0 ? <EmptyLine text="No skill template is available." /> : (
                <Group>
                  {list.slice(0, 12).map((t, index, all) => (
                    <Row key={t.templateId} title={t.name} detail={`${humanize(t.department)} · ${humanize(t.pattern)}`} status={t.requiresOwnerActivation ? "You switch it on" : undefined} tone="neutral" last={index === all.length - 1} />
                  ))}
                </Group>
              )
            }
          </Loadable>
        </Section>

        <Section title="Workflows">
          <Loadable resource={workflows} rows={3}>
            {({ workflows: list, totalWorkflows }) =>
              list.length === 0 ? <EmptyLine text="No workflow is defined." /> : (
                <View>
                  <Group>
                    {list.slice(0, 12).map((w, index, all) => (
                      <Row key={w.workflowId} title={humanize(w.workflowId)} detail={tr("{family} · run by {engine}", { family: humanize(w.family), engine: humanize(w.owningEngine) })} status={w.requiresOwnerApproval ? "Needs your approval" : undefined} tone="warn" last={index === all.length - 1} />
                    ))}
                  </Group>
                  {totalWorkflows > 12 ? <T variant="caption" className="mt-stack">{tr("Showing {a} of {b}.", { a: 12, b: totalWorkflows })}</T> : null}
                </View>
              )
            }
          </Loadable>
        </Section>

        <Section title="Schedules">
          <Loadable resource={schedules} rows={3}>
            {({ schedules: list, timezone, totalSchedules }) =>
              list.length === 0 ? <EmptyLine text="Nothing is scheduled." /> : (
                <View>
                  <Group>
                    {list.slice(0, 12).map((s, index, all) => (
                      <Row key={s.scheduleKey} title={s.name} detail={`${s.cronExpression} · ${humanize(s.ownerAuthority)}`} last={index === all.length - 1} />
                    ))}
                  </Group>
                  <T variant="caption" className="mt-stack">{tr("Times are in {timezone}.", { timezone })}{totalSchedules > 12 ? ` ${tr("Showing {a} of {b}.", { a: 12, b: totalSchedules })}` : ""}</T>
                </View>
              )
            }
          </Loadable>
        </Section>
      </Screen>
      <DetailSheet title="Skill drafted" record={built} onClose={() => setBuilt(null)} />
    </>
  );
}

export default function SkillsScreen() {
  return <Scoped>{(workspaceId) => <Skills workspaceId={workspaceId} />}</Scoped>;
}
