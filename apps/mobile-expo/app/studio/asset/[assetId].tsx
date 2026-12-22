import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SegmentedControl } from "@/components/native";
import { ActionButton, EmptyLine, GATE_LABEL, Group, Pill, Row, ScoreBar, Screen, Section, StudioImage, T, Unavailable } from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { shortHash } from "@/lib/tri/approvals";
import { dateTime } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { type AssetVersion, overallScore, reviewGate } from "@/lib/tri/studio/model";
import { useStudio } from "@/lib/tri/studio/useStudio";

function Evidence({ version }: { version: AssetVersion }) {
  const gate = reviewGate(version);
  const q = version.quality;
  const score = overallScore(q);
  return (
    <View>
      <Pill text={GATE_LABEL[gate].text} tone={GATE_LABEL[gate].tone} />
      <T variant="caption" className="mt-stack">{GATE_LABEL[gate].why}</T>
      {q ? (
        <View className="mt-item rounded-card bg-card px-inset py-inset">
          <View className="flex-row items-baseline justify-between gap-item">
            <T variant="caption" className="flex-1 uppercase tracking-[1px]">{tr("Score by {who}", { who: q.inspector })}</T>
            <T variant="figure" className={score === null ? "text-[17px] text-muted-foreground" : undefined}>{score === null ? "UNKNOWN" : `${score} / 100`}</T>
          </View>
          <View className="mt-item gap-item">
            {q.criteria.map((c) => <ScoreBar key={c.name} name={c.name} score={c.score} max={c.max} />)}
          </View>
          {q.criticalDefects.length > 0 ? (
            <View className="mt-inset">
              <T variant="caption" className="font-semi uppercase tracking-[1px] text-destructive">Critical defects</T>
              {q.criticalDefects.map((defect) => <T key={defect} variant="label" className="mt-stack">{defect}</T>)}
            </View>
          ) : null}
          <T variant="caption" className="mt-inset">{tr("Inspected: {what} · {when}", { what: q.inspected, when: dateTime(q.inspectedAt) })}</T>
          <T variant="caption" className="mt-inline">
            {q.inspectedHash === version.contentHash
              ? tr("The inspected file is this exact version ({hash}).", { hash: shortHash(version.contentHash) ?? "" })
              : tr("The inspected file ({hash}) is not this version.", { hash: shortHash(q.inspectedHash) ?? "" })}
          </T>
        </View>
      ) : null}
    </View>
  );
}

export default function AssetReviewScreen() {
  const { assetId } = useLocalSearchParams<{ assetId: string }>();
  const { available, projects } = useStudio();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const asset = projects.flatMap((p) => p.assets).find((a) => a.id === assetId);
  const [picked, setPicked] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [full, setFull] = useState<AssetVersion | null>(null);

  if (!available) {
    return (
      <Screen>
        <View className="gap-item">
          <Unavailable ticket="BT-03" title="File review" reason="Assets are listed in Studio and a signed token can be minted per asset, but the token is not the file: byte delivery needs commissioned object storage." />
          <Unavailable ticket="BT-04" title="Independent quality evidence" reason="Evaluations are listed in Studio with pass, defects and evidence, but per-criterion scores are not stored, so no score is displayed." />
        </View>
      </Screen>
    );
  }
  if (!asset) return <Screen><EmptyLine text="This file is no longer listed." /></Screen>;

  const versions = asset.versions;
  const current = versions.find((v) => v.id === picked) ?? versions[versions.length - 1]!;
  const previous = versions[versions.indexOf(current) - 1] ?? versions.find((v) => v.id !== current.id) ?? null;
  const gate = reviewGate(current);
  // No approval route exists yet; in the demonstration the decision is refused like every other action.
  const refuse = () => toast.show({ message: tr("Demo mode: nothing was sent"), symbol: "exclamationmark.triangle" });
  const tile = (v: AssetVersion) => (
    <Pressable key={v.id} accessibilityRole="button" accessibilityLabel={tr("Open version {n} full screen", { n: v.version })} onPress={() => setFull(v)} className="flex-1 active:opacity-80">
      <StudioImage imageKey={v.imageKey} imageUrl={v.imageUrl} label={tr("Version {n}", { n: v.version })} />
      {compare ? (
        <View className="mt-stack">
          <T variant="label">{tr("Version {n}", { n: v.version })}</T>
          <Pill text={GATE_LABEL[reviewGate(v)].text} tone={GATE_LABEL[reviewGate(v)].tone} className="mt-inline" />
        </View>
      ) : null}
    </Pressable>
  );

  return (
    <>
      <Screen>
        <T variant="display" accessibilityRole="header">{asset.title}</T>
        {versions.length > 1 ? (
          <View className="mt-item">
            <SegmentedControl<string>
              options={versions.map((v) => ({ label: tr("Version {n}", { n: v.version }), value: v.id }))}
              value={current.id} onChange={setPicked}
            />
          </View>
        ) : null}

        <View className="mt-item flex-row gap-item">
          {compare && previous ? [previous, current].sort((a, b) => a.version - b.version).map(tile) : tile(current)}
        </View>
        <T variant="caption" className="mt-stack">{tr("Version {n} · {note} · {when}", { n: current.version, note: current.note, when: dateTime(current.createdAt) })}</T>
        {previous ? (
          <ActionButton label={compare ? "Show one version" : "Compare side by side"} kind="quiet" className="mt-item" onPress={() => setCompare((v) => !v)} />
        ) : null}

        <Section title="Quality evidence" note={tr("For version {n}", { n: current.version })}>
          <Evidence version={current} />
        </Section>

        <Section title="This version">
          <Group>
            <Row title="File fingerprint" value={shortHash(current.contentHash)} />
            <Row title="Your decision" value={current.decision === "none" ? tr("Not decided") : tr(current.decision === "approved" ? "Approved" : "Rejected")} last />
          </Group>
        </Section>

        <View className="mt-group gap-item">
          <ActionButton label={tr("Approve version {n}", { n: current.version })} disabled={gate !== "ready"} onPress={refuse} />
          <ActionButton label="Ask for changes" kind="quiet" disabled={gate === "decided"} onPress={refuse} />
          {gate !== "ready" ? <T variant="caption">{GATE_LABEL[gate].why}</T> : null}
        </View>
      </Screen>

      <Modal visible={full !== null} animationType="fade" onRequestClose={() => setFull(null)} statusBarTranslucent>
        <View className="flex-1 justify-center bg-background" style={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12, paddingHorizontal: 12 }}>
          {full ? <StudioImage imageKey={full.imageKey} imageUrl={full.imageUrl} label={tr("Version {n}", { n: full.version })} contain /> : null}
          <ActionButton label="Close" kind="quiet" className="mt-inset" onPress={() => setFull(null)} />
        </View>
      </Modal>
    </>
  );
}
