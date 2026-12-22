import { View } from "react-native";

import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

import { T } from "./T";

export type Tone = "neutral" | "accent" | "good" | "warn" | "bad";

const dot: Record<Tone, string> = {
  neutral: "bg-muted-foreground", accent: "bg-primary", good: "bg-foreground", warn: "bg-primary", bad: "bg-destructive",
};
const label: Record<Tone, string> = {
  neutral: "text-muted-foreground", accent: "text-primary", good: "text-foreground", warn: "text-primary", bad: "text-destructive",
};

/** A status word with its mark. The word always carries the meaning; colour only supports it. */
export function Pill({ text, tone = "neutral", className }: { text: string; tone?: Tone; className?: string }) {
  const colors = useThemeColors();
  const lit = tone === "accent" || tone === "warn";
  return (
    <View className={cn("flex-row items-center gap-[6px]", className)}>
      <View className={cn("h-[7px] w-[7px] rounded-full", dot[tone])} style={lit ? { boxShadow: `0 0 8px ${colors.glow}` } : undefined} />
      <T variant="caption" className={cn("font-medium uppercase tracking-[0.8px]", label[tone])}>{text}</T>
    </View>
  );
}

/** Tone for the status words the TRIAPP server uses. */
export function toneFor(status: string): Tone {
  const s = status.toLowerCase();
  if (/(fail|error|blocked|rejected|halt|down|critical|expired|denied|unhealthy)/.test(s)) return "bad";
  if (/(pending|required|unverified|not_configured|unconfigured|awaiting|warning|paused|degraded|manual|supervised)/.test(s)) return "warn";
  if (/(verified|ready|approved|healthy|up|ok|completed|passed|active|supported|configured|live)/.test(s)) return "good";
  return "neutral";
}
