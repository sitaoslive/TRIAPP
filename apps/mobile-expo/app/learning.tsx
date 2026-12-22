import { router } from "expo-router";
import { View } from "react-native";

import { ActionButton, EmptyLine, ErrorBlock, Fact, Group, Loadable, Pill, Row, Scoped, Screen, Section, Skeleton, T } from "@/components/tri";
import { dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { LESSON_STATE, type Lesson, lessonCounts, readAdjustment } from "@/lib/tri/learning";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";
import { useWatch } from "@/lib/tri/WatchProvider";

const OUTCOME: Record<string, { label: string; tone: "good" | "bad" | "neutral" }> = {
  success: { label: "Went well", tone: "good" }, failure: { label: "Went badly", tone: "bad" }, mixed: { label: "Mixed result", tone: "neutral" },
};

function LessonCard({ lesson }: { lesson: Lesson }) {
  const state = LESSON_STATE[lesson.status] ?? { label: humanize(lesson.status), tone: "neutral" as const };
  const outcome = OUTCOME[lesson.outcome] ?? { label: humanize(lesson.outcome), tone: "neutral" as const };
  const change = readAdjustment(lesson.proposedAction);
  const params = typeof change.params.cents === "number" ? { ...change.params, amount: money(change.params.cents) } : change.params;
  return (
    <View className="mb-item overflow-hidden rounded-card border-hairline border-border bg-card px-inset py-inset">
      <View className="flex-row flex-wrap gap-stack"><Pill text={outcome.label} tone={outcome.tone} /><Pill text={state.label} tone={state.tone} /></View>
      <T variant="heading" className="mt-stack">{lesson.lessonLearned}</T>
      <T variant="caption" className="mt-item font-semi text-foreground">What happened</T>
      <T variant="caption" className="mt-inline">{lesson.observation}</T>
      <T variant="caption" className="mt-item font-semi text-foreground">What it suggests</T>
      <T variant="caption" className="mt-inline">{tr(change.title, params)}</T>
      <T variant="caption" className="mt-item">{tr("{area} · {when}", { area: humanize(lesson.sourceDomain), when: dateTime(lesson.createdAt) })}</T>
      <ActionButton
        label="Ask APEX about this" kind="quiet" className="mt-item" accessibilityLabel={`${tr("Ask APEX about this")}: ${lesson.lessonLearned}`}
        onPress={() => router.navigate({ pathname: "/apex", params: { ask: `You learned this: ${lesson.lessonLearned} What would change if we used it?` } })}
      />
    </View>
  );
}

function Learning({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const { lessons } = useWatch();
  const taste = useResource(`creativeTaste:${workspaceId}`, (signal) => api.creativeTaste(workspaceId, { signal }));
  const records = lessons.data?.records ?? null;
  const counts = lessonCounts(records);
  return (
    <Screen
      refreshing={lessons.refreshing} onRefresh={() => { lessons.refresh(); taste.refresh(); }}
      list={{
        data: records ?? [], keyExtractor: (l) => l.id,
        empty: records ? <EmptyLine text="TRIAPP has recorded no lesson yet. It learns only from outcomes it has verified, such as a real sale or a failed check, and none is recorded for this workspace." /> : lessons.error ? <ErrorBlock resource={lessons} /> : <Skeleton rows={3} />,
        renderItem: (lesson) => <LessonCard lesson={lesson} />,
      }}
    >
      <T variant="display" accessibilityRole="header">What APEX has learned</T>
      <T variant="caption" className="mt-inline">TRIAPP notes a lesson each time something it can verify goes well or badly. The learning runs on the TRI server, not on this phone.</T>

      <Section title="How it gets better" note="In plain words.">
        <Group>
          <Row title="1. It watches real outcomes" detail="Only events TRIAPP verified itself count. Nothing is learned from a guess." />
          <Row title="2. It writes down the lesson" detail="Each lesson below says what happened and what it suggests doing differently." />
          <Row title="3. You approve the change" detail="A lesson is evidence, not a change. TRIAPP uses one only after you approve it, and never to change money or rules by itself." last />
        </Group>
      </Section>

      <Section title="Lessons so far">
        <View className="flex-row gap-inset">
          <Fact label="Recorded" value={counts ? String(counts.total) : "UNKNOWN"} source="Observed" />
          <Fact label="In use" value={counts ? String(counts.applied) : "UNKNOWN"} source="Observed" />
          <Fact label="Waiting" value={counts ? String(counts.open) : "UNKNOWN"} source="Observed" />
        </View>
      </Section>

      <Section title="Your taste" note="From the creative work you approved and rejected.">
        <Loadable resource={taste} rows={2}>
          {({ profile }) => (
            <Group>
              <Row title="Work you approved" value={String(profile.approvedCount)} />
              <Row title="Work you rejected" value={String(profile.rejectedCount)} />
              <Row
                title={profile.hillClimbingReady ? "Enough decisions to improve from" : "Not enough decisions to improve from yet"}
                detail={profile.hillClimbingReady ? "TRIAPP reports it has enough of your decisions to aim new work at what you approve." : "TRIAPP needs more of your approvals and rejections before it can aim new work at your taste."}
                status={profile.hillClimbingReady ? "Ready" : "Not yet"} tone={profile.hillClimbingReady ? "good" : "neutral"} last
              />
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Did the plan match what happened" action={{ label: "Open", onPress: () => router.push("/wealth") }}>
        <EmptyLine text="Forecast against actual results is on the Wealth centre screen, from the verified ledger." />
      </Section>

      <View className="mb-item mt-group">
        <View className="flex-row items-center gap-stack"><View className="h-[14px] w-[2px] bg-primary" /><T variant="caption" className="flex-1 font-semi uppercase tracking-[1.4px] text-foreground" accessibilityRole="header">The lessons</T></View>
        <T variant="caption" className="mt-inline">Newest first. Up to 50 are kept by the server.</T>
      </View>
    </Screen>
  );
}

export default function LearningScreen() {
  return <Scoped>{(workspaceId) => <Learning workspaceId={workspaceId} />}</Scoped>;
}
