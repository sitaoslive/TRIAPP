import { tr } from "@/lib/tri/i18n";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { useReduceMotion } from "@/lib/motion";
import { useThemeColors } from "@/lib/theme";

/**
 * The APEX core: a lit centre inside instrument rings. The rings drift slowly whenever APEX is reachable; they run fast
 * and bright only in the working states below. Each state is set by the app from something that really happened (the microphone is open, a request
 * is in flight, the server reported a running operation); it never animates "executing" on its own.
 */
export type OrbState =
  | "idle" | "listening" | "recording" | "transcribing" | "thinking" | "speaking" | "planning" | "executing"
  | "awaiting_approval" | "offline" | "interrupted" | "error";

export const ORB_LABEL: Record<OrbState, string> = {
  idle: "Ready", listening: "Listening", recording: "Recording", transcribing: "Transcribing", thinking: "Thinking",
  speaking: "Speaking", planning: "Planning", executing: "Executing", awaiting_approval: "Awaiting your approval",
  offline: "Offline", interrupted: "Interrupted", error: "Something went wrong",
};

type Look = { core: "accent" | "light" | "hollow" | "dim" | "bad"; period: number; swell: number; spin: boolean };

const LOOK: Record<OrbState, Look> = {
  idle: { core: "hollow", period: 5200, swell: 0.03, spin: false },
  listening: { core: "accent", period: 1400, swell: 0.1, spin: false },
  recording: { core: "accent", period: 900, swell: 0.14, spin: false },
  transcribing: { core: "accent", period: 1100, swell: 0.05, spin: true },
  thinking: { core: "hollow", period: 1600, swell: 0.04, spin: true },
  planning: { core: "hollow", period: 2200, swell: 0.04, spin: true },
  executing: { core: "accent", period: 1800, swell: 0.03, spin: true },
  speaking: { core: "light", period: 1000, swell: 0.12, spin: false },
  awaiting_approval: { core: "hollow", period: 2600, swell: 0.06, spin: false },
  offline: { core: "dim", period: 0, swell: 0, spin: false },
  interrupted: { core: "dim", period: 0, swell: 0, spin: false },
  error: { core: "bad", period: 0, swell: 0, spin: false },
};

export function Orb({ state, size = 168 }: { state: OrbState; size?: number }) {
  const colors = useThemeColors();
  const reduce = useReduceMotion();
  const look = LOOK[state];
  const still = look.core === "dim" || look.core === "bad";
  const phase = useSharedValue(0);
  const turn = useSharedValue(0);
  const counter = useSharedValue(0);
  const swell = useSharedValue(look.swell);

  useEffect(() => {
    swell.value = look.swell;
    cancelAnimation(phase);
    cancelAnimation(turn);
    cancelAnimation(counter);
    phase.value = 0;
    if (reduce || still) return;
    if (look.period > 0) phase.value = withRepeat(withTiming(1, { duration: look.period, easing: Easing.inOut(Easing.sin) }), -1, true);
    turn.value = withRepeat(withTiming(turn.value + 360, { duration: look.spin ? look.period * 2 : 30000, easing: Easing.linear }), -1, false);
    counter.value = withRepeat(withTiming(counter.value - 360, { duration: look.spin ? look.period * 3 : 44000, easing: Easing.linear }), -1, false);
    return () => { cancelAnimation(phase); cancelAnimation(turn); cancelAnimation(counter); };
  }, [state, reduce, still, look.period, look.spin, look.swell, phase, turn, counter, swell]);

  const coreStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 + swell.value * phase.value }] }));
  const haloStyle = useAnimatedStyle(() => ({ opacity: 0.25 + 0.5 * phase.value, transform: [{ scale: 1 + swell.value * 2.2 * phase.value }] }));
  const arcStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
  const counterStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${counter.value}deg` }] }));

  const lamp = look.core === "bad" ? colors.destructive : look.core === "dim" ? colors.mutedForeground : colors.primary;
  const hot = look.core === "light" || look.core === "accent";
  const c = size / 2;
  const rTicks = size * 0.47;
  const rOuter = size * 0.405;
  const rInner = size * 0.325;
  const rCore = size * 0.21;
  const round = (r: number) => 2 * Math.PI * r;
  const fill = StyleSheet.absoluteFill;
  const id = `tri-core-${look.core}`;
  const bright = look.spin ? 1 : 0.55;

  return (
    <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel={`APEX: ${tr(ORB_LABEL[state])}`}>
      <Svg width={size} height={size} style={fill}>
        <Defs>
          <RadialGradient id={`${id}-air`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={lamp} stopOpacity={still ? 0.08 : 0.34} />
            <Stop offset="0.6" stopColor={lamp} stopOpacity={still ? 0.02 : 0.08} />
            <Stop offset="1" stopColor={lamp} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={c} cy={c} r={c} fill={`url(#${id}-air)`} />
        {/* The bezel: seventy-two graduations, every one the same. */}
        <Circle cx={c} cy={c} r={rTicks} fill="none" stroke={still ? colors.border : colors.mutedForeground} strokeOpacity={0.6}
          strokeWidth={size * 0.028} strokeDasharray={`1 ${round(rTicks) / 72 - 1}`} />
      </Svg>

      <Animated.View style={[fill, arcStyle]}>
        <Svg width={size} height={size}>
          <Circle cx={c} cy={c} r={rOuter} fill="none" stroke={lamp} strokeOpacity={bright} strokeWidth={1.5} strokeLinecap="round"
            strokeDasharray={[0.26, 0.05, 0.09, 0.1, 0.34, 0.16].map((f) => f * round(rOuter)).join(" ")} />
        </Svg>
      </Animated.View>

      <Animated.View style={[fill, counterStyle]}>
        <Svg width={size} height={size}>
          <Circle cx={c} cy={c} r={rInner} fill="none" stroke={lamp} strokeOpacity={bright * 0.75} strokeWidth={Math.max(2, size * 0.022)}
            strokeDasharray={[0.07, 0.03, 0.07, 0.03, 0.07, 0.23, 0.2, 0.3].map((f) => f * round(rInner)).join(" ")} />
        </Svg>
      </Animated.View>

      <Animated.View style={[fill, { alignItems: "center", justifyContent: "center" }, haloStyle]}>
        <View style={{ width: size * 0.54, height: size * 0.54, borderRadius: size, borderWidth: 1, borderColor: lamp }} />
      </Animated.View>

      <Animated.View style={[fill, coreStyle]}>
        <Svg width={size} height={size}>
          <Defs>
            <RadialGradient id={id} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={hot ? colors.foreground : lamp} stopOpacity={hot ? 1 : 0.42} />
              <Stop offset={look.core === "light" ? "0.7" : "0.38"} stopColor={look.core === "light" ? colors.foreground : lamp} stopOpacity={hot ? 0.95 : 0.2} />
              <Stop offset="1" stopColor={lamp} stopOpacity={hot ? 0.25 : 0.04} />
            </RadialGradient>
          </Defs>
          <Circle cx={c} cy={c} r={rCore} fill={`url(#${id})`} stroke={lamp} strokeWidth={hot ? 1 : 2} />
        </Svg>
      </Animated.View>
    </View>
  );
}
