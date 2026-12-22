import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, View } from "react-native";

import type { Gate, MissionStatus, StepStatus } from "@/lib/tri/studio/model";
import { cn } from "@/lib/utils";

import type { Tone } from "./Pill";
import { T } from "./T";

// No bundled sample pictures in TRIAPP (the blueprint's synthetic demo JPGs were not
// imported; this repository carries no binary assets). Real files arrive from the
// server as private links; a local key with no file shows the honest empty state.
const LOCAL: Record<string, number> = {};

/** One creative file at its true 4:5 shape. A missing or damaged file says so instead of leaving a hole. */
export function StudioImage({ imageKey, imageUrl, label, width, contain }: {
  imageKey?: string; imageUrl?: string; label: string; width?: number; contain?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const source = imageKey && LOCAL[imageKey] ? LOCAL[imageKey] : imageUrl ? { uri: imageUrl } : null;
  const small = width !== undefined && width < 120;
  const box = { width: width ?? ("100%" as const), aspectRatio: 4 / 5, borderRadius: small ? 10 : 16 };
  if (!source || broken) {
    return (
      <View style={box} className="items-center justify-center border-hairline border-border bg-secondary px-stack" accessibilityLabel={label}>
        {small ? null : <T variant="caption" className="text-center">{source ? "This file could not be opened. It may be damaged." : "No file has been delivered for this yet."}</T>}
      </View>
    );
  }
  return (
    <Image
      source={source} contentFit={contain ? "contain" : "cover"} accessibilityLabel={label} onError={() => setBroken(true)}
      style={box} className="border-hairline border-border"
    />
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
      className={cn("min-h-[44px] min-w-[44px] items-center justify-center rounded-control px-inset active:opacity-70", selected ? "bg-primary" : "bg-secondary")}
    >
      <T variant="label" className={selected ? "text-primary-foreground" : "text-foreground"}>{label}</T>
    </Pressable>
  );
}

/** One criterion of an inspection: its name, its score out of its maximum, and the same as a bar. */
export function ScoreBar({ name, score, max }: { name: string; score: number; max: number }) {
  const share = max > 0 ? Math.max(0, Math.min(1, score / max)) : 0;
  return (
    <View accessible accessibilityLabel={`${name}: ${score} / ${max}`}>
      <View className="flex-row items-baseline justify-between gap-item">
        <T variant="label" className="flex-1">{name}</T>
        <T variant="label" className="text-muted-foreground">{`${score} / ${max}`}</T>
      </View>
      <View className="mt-stack h-[6px] overflow-hidden rounded-full bg-secondary">
        <View className={cn("h-[6px] rounded-full", share >= 0.7 ? "bg-foreground" : "bg-primary")} style={{ width: `${share * 100}%` }} />
      </View>
    </View>
  );
}

export const GATE_LABEL: Record<Gate, { text: string; tone: Tone; why: string }> = {
  ready: { text: "Passed inspection", tone: "good", why: "Inspected and passed. You can approve this version." },
  decided: { text: "Decided", tone: "neutral", why: "This version has already been decided." },
  no_evidence: { text: "Not inspected", tone: "warn", why: "No independent inspection exists for this version, so no score is shown and it cannot be approved." },
  other_file: { text: "Inspection of another file", tone: "bad", why: "The inspection on record was made on a different file, so it does not count for this version." },
  failed: { text: "Did not pass", tone: "bad", why: "The inspection did not pass. This version cannot be approved." },
  critical_defects: { text: "Critical defect", tone: "bad", why: "The inspection found a critical defect. This version cannot be approved." },
};

export const MISSION_LABEL: Record<MissionStatus, { text: string; tone: Tone }> = {
  queued: { text: "Queued", tone: "neutral" },
  running: { text: "Running", tone: "accent" },
  waiting_approval: { text: "Waiting for your approval", tone: "warn" },
  blocked: { text: "Blocked", tone: "bad" },
  completed: { text: "Completed", tone: "good" },
  failed: { text: "Failed", tone: "bad" },
};

export const STEP_LABEL: Record<StepStatus, { text: string; tone: Tone }> = {
  done: { text: "Done", tone: "good" },
  running: { text: "Running", tone: "accent" },
  waiting: { text: "Not started", tone: "neutral" },
  blocked: { text: "Blocked", tone: "bad" },
  failed: { text: "Failed", tone: "bad" },
};
