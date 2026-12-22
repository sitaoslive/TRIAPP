import { tr } from "@/lib/tri/i18n";
import { View } from "react-native";

import { EmptyLine, Evidence, Fact, Group, Loadable, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, dateTime, humanize, money } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Review({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const { api } = useTri();
  const review = useResource(`review:${workspaceId}`, (signal) => api.weeklyReview(workspaceId, { signal }));
  const decisions = useResource(`decisions:${workspaceId}`, (signal) => api.decisions(workspaceId, { signal }));
  const goals = useResource(`goals:${workspaceId}`, (signal) => api.goals(workspaceId, { signal }));

  return (
    <Screen refreshing={review.refreshing} onRefresh={() => { review.refresh(); decisions.refresh(); goals.refresh(); }}>
      <Loadable resource={review} rows={4}>
        {({ review: r }) => (
          <View>
            <T variant="caption" className="uppercase tracking-[1px]">Where you are</T>
            <T variant="display" className="mt-inline">{humanize(r.operatingStage)}</T>
            <T variant="body" className="mt-stack text-muted-foreground">{tr("Next: {milestone}", { milestone: r.nextMilestone })}</T>
            <Evidence basis="Confirmed" source="Weekly review" workspace={workspaceName} at={dateTime(r.generatedAt)} />

            <View className="mt-group flex-row gap-inset">
              <Fact label="Revenue" value={money(r.verifiedRevenueCents)} source="Verified" />
              <Fact label="Net profit" value={money(r.verifiedNetProfitCents)} source="Verified" />
            </View>
            <View className="mt-inset flex-row gap-inset">
              <Fact label="Active ventures" value={count(r.activeVenturesCount)} source="Observed" />
              <Fact label="Ideas saved" value={count(r.capturedIdeasCount)} source="Observed" />
            </View>

            <Section title="Do next">
              {r.recommendedPriorityActions.length === 0 ? <EmptyLine text="The review recommends nothing this week." /> : (
                <Group>
                  {r.recommendedPriorityActions.map((action, index, all) => <Row key={`${index}-${action}`} title={`${index + 1}. ${action}`} last={index === all.length - 1} />)}
                </Group>
              )}
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="Follow-ups due">
        <Loadable resource={decisions} rows={1}>{({ followUpsDue }) => <Records records={followUpsDue} empty="No follow-up is due." />}</Loadable>
      </Section>
      <Section title="Decisions recorded">
        <Loadable resource={decisions} rows={1}>{({ decisions: list }) => <Records records={list} empty="No decision has been recorded with APEX yet." />}</Loadable>
      </Section>
      <Section title="Goals">
        <Loadable resource={goals} rows={1}>{({ goals: list }) => <Records records={list} empty="No goal has been set in this workspace." />}</Loadable>
      </Section>
    </Screen>
  );
}

export default function ReviewScreen() {
  return <Scoped>{(workspaceId, workspaceName) => <Review workspaceId={workspaceId} workspaceName={workspaceName} />}</Scoped>;
}
