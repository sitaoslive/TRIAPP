import { SymbolView } from "expo-symbols";
import { View } from "react-native";

import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { useTri } from "@/lib/tri/TriProvider";
import { cn } from "@/lib/utils";

import { Brackets } from "./Hud";
import { Pill } from "./Pill";
import { T } from "./T";

type BannerTone = "demo" | "offline" | "incident" | "critical";

const edge: Record<BannerTone, string> = {
  demo: "border-primary", offline: "border-border", incident: "border-primary", critical: "border-destructive",
};

/** A state the owner must not miss: synthetic data, no connection, or an incident reported by the server. */
export function Banner({ tone, label, title, detail, className }: { tone: BannerTone; label: string; title: string; detail?: string; className?: string }) {
  const colors = useThemeColors();
  const icon = tone === "demo" ? "eye" : tone === "offline" ? "wifi.slash" : "exclamationmark.triangle";
  const tint = tone === "critical" ? colors.destructive : tone === "offline" ? colors.mutedForeground : colors.primary;
  return (
    <View className={cn("flex-row gap-item rounded-card border-hairline bg-card px-inset py-inset", tone === "critical" ? edge.critical : "border-border", className)} accessibilityRole="alert">
      {tone === "offline" ? null : <Brackets />}
      <SymbolView {...symbolProps(icon)} size={20} tintColor={tint} />
      <View className="flex-1">
        <Pill text={label} tone={tone === "critical" ? "bad" : tone === "offline" ? "neutral" : "accent"} />
        <T variant="label" className="mt-stack">{title}</T>
        {detail ? <T variant="caption" className="mt-inline">{detail}</T> : null}
      </View>
    </View>
  );
}

/** One line on every screen while the data is synthetic or the server cannot be reached. */
export function ModeLine({ className }: { className?: string }) {
  const { demo, reachable, env } = useTri();
  if (!demo && reachable !== false && env !== "sandbox") return null;
  return (
    <View className={cn("flex-row flex-wrap items-center gap-item", className)}>
      {demo ? <Pill text="Synthetic data" tone="accent" /> : null}
      {demo ? <Pill text="Actions off" tone="neutral" /> : null}
      {!demo && reachable === false ? <Pill text="Offline" tone="bad" /> : null}
      {!demo && env === "sandbox" ? <Pill text="Sandbox" tone="neutral" /> : null}
    </View>
  );
}
