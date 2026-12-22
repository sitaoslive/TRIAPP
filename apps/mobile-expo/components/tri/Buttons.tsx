import { SymbolView } from "expo-symbols";
import { ActivityIndicator, Pressable, type PressableProps, View } from "react-native";

import { tr } from "@/lib/tri/i18n";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

import { T } from "./T";

type Kind = "primary" | "quiet" | "danger";

const surface: Record<Kind, string> = {
  primary: "bg-primary active:opacity-80",
  quiet: "bg-secondary active:opacity-70",
  danger: "bg-destructive active:opacity-80",
};
const ink: Record<Kind, string> = { primary: "text-primary-foreground", quiet: "text-foreground", danger: "text-destructive-foreground" };

export function ActionButton({ label, kind = "primary", busy, disabled, icon, className, ...props }: PressableProps & {
  label: string; kind?: Kind; busy?: boolean; icon?: Parameters<typeof symbolProps>[0]; className?: string;
}) {
  const colors = useThemeColors();
  const off = disabled || busy;
  const tint = kind === "quiet" ? colors.foreground : colors.primaryForeground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      className={cn("min-h-[52px] flex-row items-center justify-center gap-stack rounded-control px-inset", surface[kind], off && "opacity-50", className)}
      style={kind === "primary" && !off ? { boxShadow: `0 0 26px ${colors.glow}` } : undefined}
      {...props}
    >
      {busy ? <ActivityIndicator color={tint} /> : icon ? <SymbolView {...symbolProps(icon)} size={18} tintColor={tint} /> : null}
      <T variant="heading" className={ink[kind]}>{label}</T>
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, tone = "plain", size = 44 }: {
  icon: Parameters<typeof symbolProps>[0]; label: string; onPress: () => void; tone?: "plain" | "accent" | "surface"; size?: number;
}) {
  const colors = useThemeColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={tr(label)} onPress={onPress} className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60">
      <View
        className={cn("items-center justify-center rounded-full", tone === "accent" && "bg-primary", tone === "surface" && "border-hairline border-border bg-card")}
        style={{ width: size, height: size }}
      >
        <SymbolView {...symbolProps(icon)} size={20} tintColor={tone === "accent" ? colors.primaryForeground : colors.foreground} />
      </View>
    </Pressable>
  );
}
