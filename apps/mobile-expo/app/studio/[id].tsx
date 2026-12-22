import { router, useLocalSearchParams } from "expo-router";
import { Pressable, View } from "react-native";

import { EmptyLine, GATE_LABEL, Group, Pill, Row, Screen, Section, StudioImage, T, Unavailable } from "@/components/tri";
import { dateTime } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { reviewGate, type Stage } from "@/lib/tri/studio/model";
import { useStudio } from "@/lib/tri/studio/useStudio";

export const STAGE_LABEL: Record<Stage, string> = {
  brief: "Brief written", concepts: "Choosing a concept", production: "In production", review: "Ready for your review", approved: "Approved",
};

export default function StudioProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { available, projects } = useStudio();
  const project = projects.find((p) => p.id === id);

  if (!available) {
    return (
      <Screen>
        <Unavailable ticket="BT-03" title="Creative project" reason="Creative projects are listed in Studio from the server, but there is no project detail or concept-board route yet, so this page has nothing more to show." />
      </Screen>
    );
  }
  if (!project) return <Screen><EmptyLine text="This project is no longer listed." /></Screen>;

  return (
    <Screen>
      <T variant="caption" className="font-semi uppercase tracking-[1.4px] text-primary">{project.forWhat}</T>
      <T variant="display" className="mt-inline" accessibilityRole="header">{project.name}</T>
      <Pill text={STAGE_LABEL[project.stage]} tone={project.stage === "review" ? "accent" : "neutral"} className="mt-stack" />
      <T variant="caption" className="mt-stack">{tr("Updated {when}", { when: dateTime(project.updatedAt) })}</T>

      <Section title="Brief">
        <Group>
          <Row title="Goal" detail={project.brief.goal} />
          <Row title="Audience" detail={project.brief.audience} />
          <Row title="Message" detail={project.brief.message} last />
        </Group>
      </Section>

      <Section title="Concept board" note="Directions to choose from. The chosen one guides everything produced after it.">
        {project.concepts.length === 0 ? <EmptyLine text="No concept has been prepared for this project yet." /> : (
          <View className="gap-group">
            {project.concepts.map((concept) => (
              <View key={concept.id}>
                <StudioImage imageKey={concept.imageKey} imageUrl={concept.imageUrl} label={concept.title} />
                <View className="mt-item flex-row items-center justify-between gap-item">
                  <T variant="title" className="flex-1">{concept.title}</T>
                  {concept.chosen ? <Pill text="Chosen" tone="accent" /> : null}
                </View>
                <T variant="body" className="mt-inline text-muted-foreground">{concept.direction}</T>
                <View className="mt-item flex-row gap-stack" accessibilityLabel={tr("Colour palette")}>
                  {concept.palette.map((colour) => (
                    <View key={colour} className="h-[24px] w-[24px] rounded-full border-hairline border-border" style={{ backgroundColor: colour }} />
                  ))}
                </View>
              </View>
            ))}
          </View>
        )}
      </Section>

      <Section title="Produced files" note="Open one to review it, compare versions and see its inspection.">
        {project.assets.length === 0 ? <EmptyLine text="Nothing has been produced for this project yet." /> : (
          <Group>
            {project.assets.map((asset) => {
              const latest = asset.versions[asset.versions.length - 1]!;
              const gate = GATE_LABEL[reviewGate(latest)];
              return (
                <Pressable
                  key={asset.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/studio/asset/[assetId]", params: { assetId: asset.id } })}
                  className="flex-row items-center gap-item px-inset py-item active:bg-secondary"
                >
                  <StudioImage imageKey={latest.imageKey} imageUrl={latest.imageUrl} label={asset.title} width={56} />
                  <View className="flex-1">
                    <T variant="label">{asset.title}</T>
                    <T variant="caption" className="mt-[2px]">{tr(asset.versions.length === 1 ? "1 version" : "{n} versions", { n: asset.versions.length })}</T>
                    <Pill text={gate.text} tone={gate.tone} className="mt-[6px]" />
                  </View>
                </Pressable>
              );
            })}
          </Group>
        )}
      </Section>
    </Screen>
  );
}
