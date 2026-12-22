import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { ActionButton, Chip, Field, Group, Pill, Row, Scoped, Screen, T } from "@/components/tri";
import { describeError } from "@/lib/tri/errors";
import { tr } from "@/lib/tri/i18n";
import { type Brief, briefToCommand, EMPTY_BRIEF, type Kind, parseBrief, stepReady, WIZARD_STEPS } from "@/lib/tri/studio/model";
import { prefs } from "@/lib/tri/storage";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";

const KINDS: { value: Kind; label: string }[] = [
  { value: "image", label: "Images" }, { value: "video", label: "Video" }, { value: "cover", label: "Cover" }, { value: "other", label: "Something else" },
];
const TONES = ["Sober", "Bold", "Warm", "Technical", "Playful", "Premium"];
const STEP_TITLE = ["What is it for?", "What should it achieve?", "How should it feel?", "Check the brief"];

function Wizard({ workspaceId }: { workspaceId: string }) {
  const { api, language, scope } = useTri();
  // Kept with the conversation data, so it is removed with it when the owner signs out.
  const draftKey = `tri.apex:${scope}:studioDraft:${workspaceId}`;
  const [brief, setBrief] = useState<Brief>(EMPTY_BRIEF);
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState(0);
  const [reply, setReply] = useState<{ summary: string; executed: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    void prefs.get(draftKey).then((raw) => { if (alive) { setBrief(parseBrief(raw)); setLoaded(true); } });
    return () => { alive = false; };
  }, [draftKey]);
  useEffect(() => { if (loaded && !reply) void prefs.set(draftKey, JSON.stringify(brief)); }, [brief, loaded, reply, draftKey]);

  const set = <K extends keyof Brief>(key: K, value: Brief[K]) => setBrief((b) => ({ ...b, [key]: value }));
  const command = briefToCommand({ ...brief, tone: brief.tone.map((t) => tr(t)) }, language);
  const send = useAction(() => api.command(workspaceId, command));
  const submit = async () => {
    const answer = await send.run();
    if (!answer) return;
    void prefs.remove(draftKey);
    setReply({ summary: answer.result.summary, executed: answer.result.executedDeterministically });
  };
  const problem = send.error ? describeError(send.error) : null;
  const last = step === WIZARD_STEPS - 1;

  if (reply) {
    return (
      <Screen>
        <T variant="display">Brief sent to APEX</T>
        <T variant="caption" className="mt-inline">This is APEX's answer. A project appears in Studio only once the server lists it.</T>
        <View className="mt-group rounded-card bg-card px-inset py-inset">
          <T variant="caption" className="font-semi uppercase tracking-[1.4px] text-primary">APEX</T>
          <T variant="quote" className="mt-stack">{reply.summary}</T>
          <Pill text={reply.executed ? "Answered from server records" : "Nothing was executed"} tone={reply.executed ? "good" : "warn"} className="mt-item" />
        </View>
        <ActionButton label="Back to Studio" className="mt-group" onPress={() => router.back()} />
        <ActionButton label="Open approvals" kind="quiet" className="mt-item" onPress={() => router.replace("/approvals")} />
      </Screen>
    );
  }

  return (
    <Screen keyboard>
      <T variant="caption" className="font-semi uppercase tracking-[1.4px] text-primary">{tr("Step {n} of {total}", { n: step + 1, total: WIZARD_STEPS })}</T>
      <T variant="display" className="mt-inline" accessibilityRole="header">{STEP_TITLE[step]!}</T>

      {step === 0 ? (
        <View className="mt-group">
          <T variant="caption" className="mb-stack">What do you need?</T>
          <View className="flex-row flex-wrap gap-stack">
            {KINDS.map((k) => <Chip key={k.value} label={k.label} selected={brief.kind === k.value} onPress={() => set("kind", k.value)} />)}
          </View>
          <Field label="Which business or product is it for?" className="mt-group" value={brief.forWhat} onChangeText={(v) => set("forWhat", v)} placeholder="For example, ACTION LAB" maxLength={120} autoCapitalize="words" />
        </View>
      ) : null}

      {step === 1 ? (
        <View className="mt-group gap-item">
          <Field label="What should it achieve?" value={brief.goal} onChangeText={(v) => set("goal", v)} placeholder="For example, announce the launch" multiline maxLength={600} />
          <Field label="Who is it for?" value={brief.audience} onChangeText={(v) => set("audience", v)} placeholder="The people who should stop and look" multiline maxLength={600} />
          <Field label="The one thing it must say (optional)" value={brief.message} onChangeText={(v) => set("message", v)} placeholder="A sentence in your own words" multiline maxLength={600} />
        </View>
      ) : null}

      {step === 2 ? (
        <View className="mt-group">
          <T variant="caption" className="mb-stack">Tone (pick any)</T>
          <View className="flex-row flex-wrap gap-stack">
            {TONES.map((tone) => (
              <Chip
                key={tone} label={tone} selected={brief.tone.includes(tone)}
                onPress={() => set("tone", brief.tone.includes(tone) ? brief.tone.filter((t) => t !== tone) : [...brief.tone, tone])}
              />
            ))}
          </View>
          <Field label="Must include (optional)" className="mt-group" value={brief.mustInclude} onChangeText={(v) => set("mustInclude", v)} placeholder="A product, a colour, a place" multiline maxLength={600} />
          <Field label="Must avoid (optional)" className="mt-item" value={brief.mustAvoid} onChangeText={(v) => set("mustAvoid", v)} placeholder="Anything that would be wrong for the brand" multiline maxLength={600} />
        </View>
      ) : null}

      {last ? (
        <View className="mt-group">
          <T variant="caption" className="mb-item">This is exactly what APEX will receive. Nothing is produced or spent without your approval.</T>
          <Group>
            {command.split("\n").map((line, index, all) => {
              const cut = line.indexOf(": ");
              const plain = index === 0 || index === all.length - 1 || cut < 0;
              return <Row key={line} title={plain ? line : line.slice(0, cut)} detail={plain ? undefined : line.slice(cut + 2)} last={index === all.length - 1} />;
            })}
          </Group>
          {problem ? (
            <View className="mt-item rounded-control border-hairline border-destructive px-inset py-item" accessibilityLiveRegion="polite">
              <T variant="label" className="text-destructive">{problem.title}</T>
              <T variant="caption" className="mt-inline">{problem.next}</T>
              {send.error && (send.error.kind === "timeout" || send.error.kind === "offline") ? (
                <T variant="caption" className="mt-inline text-foreground">The outcome is unknown: the request may still have reached the server. Check APEX before sending it again.</T>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <View className="mt-group flex-row gap-item">
        {step > 0 ? <ActionButton label="Back" kind="quiet" className="flex-1" disabled={send.busy} onPress={() => setStep(step - 1)} /> : null}
        {last
          ? <ActionButton label="Send to APEX" className="flex-1" busy={send.busy} onPress={() => void submit()} />
          : <ActionButton label="Next" className="flex-1" disabled={!stepReady(step, brief)} onPress={() => setStep(step + 1)} />}
      </View>
      {!last && !stepReady(step, brief) ? <T variant="caption" className="mt-stack">Answer the questions above to continue. Your answers are kept if you leave.</T> : null}
    </Screen>
  );
}

export default function NewStudioProjectScreen() {
  return <Scoped>{(workspaceId) => <Wizard workspaceId={workspaceId} />}</Scoped>;
}
