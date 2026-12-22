import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import {
  ActionButton, Fact, Field, Group, Links, Loadable, Pill, Records, Row, Scoped, Screen, Section, StudioImage, T,
} from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { destinationsIn } from "@/lib/tri/destinations";
import { describeError } from "@/lib/tri/errors";
import { tr } from "@/lib/tri/i18n";
import { count } from "@/lib/tri/format";
import { invalidate } from "@/lib/tri/resourceCache";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";
import { useStudio } from "@/lib/tri/studio/useStudio";
import { useResource } from "@/lib/tri/useResource";

import { STAGE_LABEL } from "../studio/[id]";

function Studio({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const toast = useToast();
  const studio = useStudio();
  const skills = useResource(`skills:${workspaceId}`, (signal) => api.skillDashboard(workspaceId, { signal }));
  const ideas = useResource(`ideas:${workspaceId}`, (signal) => api.ideas(workspaceId, { signal }));
  const plans = useResource(`youtube:${workspaceId}`, (signal) => api.youtubePlans(workspaceId, { signal }));
  const kdp = useResource(`kdp:${workspaceId}`, (signal) => api.kdpProjects(workspaceId, { signal }));
  const projects = useResource(`studio-projects:${workspaceId}`, (signal) => api.studioProjects(workspaceId, { signal }));
  const assets = useResource(`studio-assets:${workspaceId}`, (signal) => api.studioAssets(workspaceId, { signal }));
  const evaluations = useResource(`studio-evaluations:${workspaceId}`, (signal) => api.studioEvaluations(workspaceId, { signal }));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const capture = useAction(() =>
    api.captureIdea({ workspaceId, title: title.trim(), description: description.trim(), businessArea: "creative", sourceChannel: "tri_text" }),
  );
  const save = async () => {
    if ((await capture.run()) === null) return;
    setTitle(""); setDescription("");
    invalidate(`ideas:${workspaceId}`);
    toast.show({ message: tr("Idea saved"), symbol: "lightbulb" });
  };
  const problem = capture.error ? describeError(capture.error) : null;

  return (
    <Screen
      tab keyboard title="Studio" subtitle="What TRI is making, and what it can be taught to make."
      refreshing={skills.refreshing}
      onRefresh={() => { skills.refresh(); ideas.refresh(); plans.refresh(); kdp.refresh(); projects.refresh(); assets.refresh(); evaluations.refresh(); }}
    >
      <Section title="Creative projects">
        {studio.available ? (
          <View className="gap-item">
            {studio.projects.map((project) => {
              const cover = project.concepts.find((c) => c.chosen) ?? project.concepts[0];
              return (
                <Pressable
                  key={project.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/studio/[id]", params: { id: project.id } })}
                  className="flex-row items-center gap-item rounded-card bg-card px-inset py-inset active:bg-secondary"
                >
                  {cover ? <StudioImage imageKey={cover.imageKey} imageUrl={cover.imageUrl} label={project.name} width={64} /> : null}
                  <View className="flex-1">
                    <T variant="caption" className="font-semi uppercase tracking-[1px] text-primary">{project.forWhat}</T>
                    <T variant="heading" className="mt-[2px]">{project.name}</T>
                    <Pill text={STAGE_LABEL[project.stage]} tone={project.stage === "review" ? "accent" : "neutral"} className="mt-[6px]" />
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Loadable resource={projects} rows={2}>
            {({ projects: list }) => <Records records={list} empty="No creative project is recorded yet. Start one with a brief." />}
          </Loadable>
        )}
        <ActionButton label="New creative project" className="mt-item" onPress={() => router.push("/studio/new")} />
      </Section>

      <Section title="Finished files" note="Assets and media jobs from the server. A signed token can be minted per asset; file bytes need commissioned storage (BT-03).">
        <Loadable resource={assets} rows={2}>
          {({ assets: list, mediaJobs }) => (
            <>
              <Records records={list} empty="No finished file is recorded yet." />
              {mediaJobs.length > 0 ? <Records records={mediaJobs} empty="" /> : null}
            </>
          )}
        </Loadable>
      </Section>

      <Section title="Quality evidence" note="Independent evaluations from the server. Per-criterion scores are not stored, so none is shown (BT-04).">
        <Loadable resource={evaluations} rows={2}>
          {({ evaluations: list }) => <Records records={list} empty="No independent evaluation is recorded yet." />}
        </Loadable>
      </Section>

      <Section title="In production">
        <Group>
          <Row
            title="YouTube plans" icon="video"
            value={plans.data ? count(plans.data.plans.length) : plans.error ? null : "…"}
            onPress={() => router.push("/youtube")}
          />
          <Row
            title="Publishing projects" icon="book"
            value={kdp.data ? count(kdp.data.projects.length) : kdp.error ? null : "…"}
            last onPress={() => router.push("/products")}
          />
        </Group>
      </Section>

      <Section title="Skills" action={{ label: "Open", onPress: () => router.push("/skills") }}>
        <Loadable resource={skills} rows={1}>
          {({ dashboard }) => (
            <View className="flex-row gap-inset">
              <Fact label="Active" value={count(dashboard.activeSkills)} source="Skill Factory" />
              <Fact label="Certified" value={count(dashboard.certifiedSkills)} source="Skill Factory" />
              <Fact label="Templates" value={count(dashboard.availableTemplates)} source="Skill Factory" />
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Capture an idea" note="Saved to this workspace's idea list on the server.">
        <Field label="Idea" value={title} onChangeText={setTitle} placeholder="A short name for it" maxLength={200} />
        <Field label="What it is" className="mt-item" value={description} onChangeText={setDescription} placeholder="Describe it in a sentence or two" multiline maxLength={4000} />
        {problem ? <T variant="caption" className="mt-stack text-destructive">{tr(problem.title)}. {tr(problem.next)}</T> : null}
        <ActionButton label="Save idea" className="mt-item" busy={capture.busy} disabled={!title.trim() || !description.trim()} onPress={() => void save()} />
      </Section>

      <Section title="Saved ideas">
        <Loadable resource={ideas} rows={2}>
          {({ ideas: list }) => <Records records={list} empty="No idea has been saved in this workspace yet." />}
        </Loadable>
      </Section>

      <Section title="Tools">
        <Links items={destinationsIn("creative")} />
      </Section>

    </Screen>
  );
}

export default function StudioScreen() {
  return <Scoped tab title="Studio">{(workspaceId) => <Studio workspaceId={workspaceId} />}</Scoped>;
}
