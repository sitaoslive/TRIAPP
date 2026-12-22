import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Pattern, RadialGradient, Rect, Stop } from "react-native-svg";

import { useReduceMotion } from "@/lib/motion";
import { symbolProps } from "@/lib/symbols";
import { radius, useThemeColors } from "@/lib/theme";
import { tr } from "@/lib/tri/i18n";
import { cn } from "@/lib/utils";

import { T } from "./T";

const BACKDROP_HEIGHT = 520;

/** The room the screens sit in: the lamp's light from above, a faint survey grid, and one slow scan. Decoration only. */
export function Backdrop() {
  const colors = useThemeColors();
  const reduce = useReduceMotion();
  const { width } = useWindowDimensions();
  const scan = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(scan);
    scan.value = 0;
    if (reduce) return;
    scan.value = withRepeat(withTiming(1, { duration: 7200, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(scan);
  }, [reduce, scan]);

  const scanStyle = useAnimatedStyle(() => ({
    opacity: 0.22 * Math.sin(Math.PI * scan.value),
    transform: [{ translateY: scan.value * BACKDROP_HEIGHT }],
  }));

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={BACKDROP_HEIGHT}>
        <Defs>
          <Pattern id="tri-grid" width={32} height={32} patternUnits="userSpaceOnUse">
            <Path d="M32 0H0V32" fill="none" stroke={colors.foreground} strokeOpacity={0.055} strokeWidth={1} />
          </Pattern>
          <LinearGradient id="tri-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.background} stopOpacity={0} />
            <Stop offset="1" stopColor={colors.background} stopOpacity={1} />
          </LinearGradient>
          <RadialGradient id="tri-lamp" cx="50%" cy="0%" rx="80%" ry="62%" fx="50%" fy="0%">
            <Stop offset="0" stopColor={colors.primary} stopOpacity={0.3} />
            <Stop offset="0.55" stopColor={colors.primary} stopOpacity={0.07} />
            <Stop offset="1" stopColor={colors.primary} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={width} height={BACKDROP_HEIGHT} fill="url(#tri-grid)" />
        <Rect width={width} height={BACKDROP_HEIGHT} fill="url(#tri-fade)" />
        <Rect width={width} height={BACKDROP_HEIGHT} fill="url(#tri-lamp)" />
      </Svg>
      {reduce ? null : (
        <Animated.View style={[{ position: "absolute", top: 0, left: 0, right: 0, height: 1, backgroundColor: colors.primary }, scanStyle]} />
      )}
    </View>
  );
}

/** Lit corners on a panel that holds something the owner must not miss. Sits inside a `rounded-card` surface. */
export function Brackets({ size = 20 }: { size?: number }) {
  const color = useThemeColors().primary;
  const mark = { position: "absolute", width: size, height: size, borderColor: color } as const;
  const w = 1.5;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[mark, { top: 0, left: 0, borderTopWidth: w, borderLeftWidth: w, borderTopLeftRadius: radius.card }]} />
      <View style={[mark, { top: 0, right: 0, borderTopWidth: w, borderRightWidth: w, borderTopRightRadius: radius.card }]} />
      <View style={[mark, { bottom: 0, left: 0, borderBottomWidth: w, borderLeftWidth: w, borderBottomLeftRadius: radius.card }]} />
      <View style={[mark, { bottom: 0, right: 0, borderBottomWidth: w, borderRightWidth: w, borderBottomRightRadius: radius.card }]} />
    </View>
  );
}

/** One instrument reading: a count the server reported, under its name. */
export function Readout({ label, value, lit, onPress }: { label: string; value: string; lit?: boolean; onPress?: () => void }) {
  const colors = useThemeColors();
  const body = (
    <View
      className={cn("min-h-[72px] flex-1 justify-between rounded-control border-hairline bg-card px-item py-item", lit ? "border-primary" : "border-border")}
      style={lit ? { boxShadow: `0 0 18px ${colors.glowSoft}` } : undefined}
    >
      <T className="font-semi text-[11px] uppercase leading-[14px] tracking-[1.2px] text-muted-foreground" numberOfLines={2}>{label}</T>
      <T variant="figure" className={cn("mt-inline", lit && "text-primary")} style={{ fontVariant: ["tabular-nums"] }} numberOfLines={1}>{value}</T>
    </View>
  );
  if (!onPress) return <View className="flex-1">{body}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${tr(label)}: ${value}`} onPress={onPress} className="flex-1 active:opacity-70">
      {body}
    </Pressable>
  );
}

/** The phone's own clock, to the second: the one thing on the screen that is always live. */
export function Clock({ className }: { className?: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <T className={cn("font-semi text-[13px] leading-[18px] tracking-[1.6px] text-muted-foreground", className)} style={{ fontVariant: ["tabular-nums"] }}>
      {`${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`}
    </T>
  );
}

/** The voice control that floats over every main screen: the lamp itself, breathing. */
export function VoiceButton({ onPress, style }: { onPress: () => void; style?: object }) {
  const colors = useThemeColors();
  const reduce = useReduceMotion();
  const pulse = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(pulse);
    pulse.value = 0;
    if (reduce) return;
    pulse.value = withRepeat(withTiming(1, { duration: 2400, easing: Easing.out(Easing.cubic) }), -1, false);
    return () => cancelAnimation(pulse);
  }, [reduce, pulse]);

  const ring = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - pulse.value), transform: [{ scale: 1 + 0.55 * pulse.value }] }));

  return (
    <View pointerEvents="box-none" style={[{ position: "absolute", width: 60, height: 60, alignItems: "center", justifyContent: "center" }, style]}>
      <Animated.View pointerEvents="none" style={[{ position: "absolute", width: 60, height: 60, borderRadius: 30, borderWidth: 1.5, borderColor: colors.primary }, ring]} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("Talk to APEX")}
        onPress={onPress}
        className="h-[60px] w-[60px] items-center justify-center rounded-full bg-primary active:opacity-80"
        style={{ boxShadow: `0 0 28px ${colors.glow}` }}
      >
        <SymbolView {...symbolProps("mic.fill")} size={24} tintColor={colors.primaryForeground} />
      </Pressable>
    </View>
  );
}

/** A share of a whole, said in numbers first and drawn second. */
/** `value` replaces the plain "done / of" reading, for amounts that need their own wording. */
export function Meter({ name, done, of, last, value }: { name: string; done: number; of: number; last?: boolean; value?: string }) {
  const colors = useThemeColors();
  const share = of > 0 ? Math.max(0, Math.min(1, done / of)) : 0;
  return (
    <View className={cn("px-inset py-item", !last && "border-b-hairline border-border")} accessible accessibilityLabel={`${name}: ${value ?? `${done} / ${of}`}`}>
      <View className="flex-row items-baseline justify-between gap-item">
        <T variant="label" className="flex-1" numberOfLines={1}>{name}</T>
        <T variant="caption" className={cn("font-semi", done > 0 ? "text-foreground" : "text-muted-foreground")} style={{ fontVariant: ["tabular-nums"] }}>{value ?? `${done} / ${of}`}</T>
      </View>
      <View className="mt-stack h-[4px] overflow-hidden rounded-full bg-secondary">
        {share > 0 ? <View className="h-[4px] rounded-full bg-primary" style={{ width: `${Math.max(3, share * 100)}%`, boxShadow: `0 0 8px ${colors.glow}` }} /> : null}
      </View>
    </View>
  );
}
