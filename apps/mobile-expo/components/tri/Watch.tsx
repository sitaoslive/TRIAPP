import { router } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from "react-native-svg";

import { useReduceMotion } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme";
import { dateTime } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import type { Signal, SignalLevel } from "@/lib/tri/proactive";
import { useWatch, WATCH_EVERY_MS } from "@/lib/tri/WatchProvider";

import { Row } from "./Blocks";
import { IconButton } from "./Buttons";
import { Brackets } from "./Hud";
import { Skeleton } from "./Loadable";
import { Pill, type Tone } from "./Pill";
import { T } from "./T";

const LEVEL: Record<SignalLevel, { label: string; tone: Tone }> = {
  critical: { label: "Urgent", tone: "bad" },
  high: { label: "Needs you", tone: "accent" },
  normal: { label: "Note", tone: "neutral" },
};

/** A sweep that turns while APEX keeps watch. Decoration: the words beside it carry the meaning. */
export function Radar({ size = 44, alert }: { size?: number; alert?: boolean }) {
  const colors = useThemeColors();
  const reduce = useReduceMotion();
  const turn = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(turn);
    turn.value = 0;
    if (reduce) return;
    turn.value = withRepeat(withTiming(1, { duration: alert ? 1800 : 3600, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(turn);
  }, [reduce, alert, turn]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 360}deg` }] }));
  const c = size / 2;
  const r = c - 1.5;
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size}>
        <Circle cx={c} cy={c} r={r} fill="none" stroke={colors.primary} strokeOpacity={0.55} strokeWidth={1} />
        <Circle cx={c} cy={c} r={r * 0.62} fill="none" stroke={colors.foreground} strokeOpacity={0.16} strokeWidth={1} />
        <Circle cx={c} cy={c} r={r * 0.28} fill="none" stroke={colors.foreground} strokeOpacity={0.16} strokeWidth={1} />
        <Path d={`M${c} 1.5V${size - 1.5}M1.5 ${c}H${size - 1.5}`} stroke={colors.foreground} strokeOpacity={0.1} strokeWidth={1} />
      </Svg>
      <Animated.View style={[{ position: "absolute", top: 0, left: 0, width: size, height: size }, sweep]}>
        <Svg width={size} height={size}>
          <Defs>
            <LinearGradient id="tri-sweep" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={colors.primary} stopOpacity={0} />
              <Stop offset="1" stopColor={colors.primary} stopOpacity={0.55} />
            </LinearGradient>
          </Defs>
          <Path d={`M${c} ${c}L${c} ${c - r}A${r} ${r} 0 0 1 ${c + r} ${c}Z`} fill="url(#tri-sweep)" />
          <Path d={`M${c} ${c}L${c + r} ${c}`} stroke={colors.primary} strokeWidth={1.5} />
        </Svg>
      </Animated.View>
      <View style={{ position: "absolute", top: c - 2.5, left: c - 2.5, width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.primary, boxShadow: `0 0 8px ${colors.glow}` }} />
    </View>
  );
}

function SignalRow({ signal, last }: { signal: Signal; last: boolean }) {
  const level = LEVEL[signal.level];
  return (
    <Row
      title={signal.raw ? signal.title : tr(signal.title, signal.params)}
      detail={signal.detail ? tr(signal.detail, signal.detailParams) : undefined}
      status={`${tr(level.label)} · ${tr(signal.source)}`}
      tone={level.tone}
      last={last}
      onPress={() => router.push(signal.route as never)}
    />
  );
}

/** What APEX found on its own since the app opened, most urgent first, with when it last looked. */
export function WatchPanel() {
  const { signals, checkedAt, pending, checkNow, mood } = useWatch();
  const lit = signals.some((s) => s.level !== "normal");
  const shown = signals.slice(0, 5);
  const seconds = Math.round(WATCH_EVERY_MS / 1000);
  return (
    <View className="overflow-hidden rounded-card border-hairline border-border bg-card" accessibilityLiveRegion="polite">
      {lit ? <Brackets /> : null}
      <View className="min-h-[64px] flex-row items-center gap-item px-inset py-item">
        <Radar alert={mood === "error"} />
        <View className="flex-1">
          <T variant="caption" className="font-semi uppercase tracking-[1.6px] text-primary">APEX is watching</T>
          <T variant="caption" className="mt-[2px]">
            {checkedAt ? tr("Last checked {when}. Looks again every {n} seconds.", { when: dateTime(checkedAt), n: seconds }) : tr("Checking now.")}
          </T>
        </View>
        <IconButton icon="arrow.clockwise" label="Check now" onPress={checkNow} />
      </View>
      <View className="border-t-hairline border-border">
        {pending ? <Skeleton rows={2} /> : shown.length === 0 ? (
          <View className="px-inset py-inset">
            <Pill text="All quiet" tone="good" />
            <T variant="caption" className="mt-stack">APEX read your approvals, its briefing alerts, the audit log, the trading rules, the release checks, the marketplaces and the print packages, and found nothing that needs you.</T>
          </View>
        ) : shown.map((s, index) => <SignalRow key={s.id} signal={s} last={index === shown.length - 1} />)}
      </View>
      {signals.length > shown.length ? (
        <Pressable accessibilityRole="button" onPress={() => router.push("/notifications")} className="min-h-[44px] justify-center border-t-hairline border-border px-inset active:bg-secondary">
          <T variant="label" className="text-primary">{tr("{n} more", { n: signals.length - shown.length })}</T>
        </Pressable>
      ) : null}
    </View>
  );
}
