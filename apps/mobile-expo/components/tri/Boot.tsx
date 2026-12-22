import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { tempo, useReduceMotion } from "@/lib/motion";
import { serverRoutes } from "@/lib/tri/contract/routes";
import { tr } from "@/lib/tri/i18n";
import { SERVER_HOST } from "@/lib/tri/mode";
import { useTri } from "@/lib/tri/TriProvider";

import { Backdrop } from "./Hud";
import { Orb } from "./Orb";
import { Pill } from "./Pill";
import { T } from "./T";

// Once per launch: the app's opening title. It reports only what is already known and never delays a tap.
let played = false;
const HOLD = 2100;

export function Boot() {
  const { demo, status } = useTri();
  const reduce = useReduceMotion();
  const [gone, setGone] = useState(played);
  const rise = useSharedValue(0.6);
  const veil = useSharedValue(1);

  useEffect(() => {
    if (gone) return;
    rise.value = withSpring(1, { dampingRatio: 1, duration: tempo.screen });
    veil.value = withDelay(HOLD, withTiming(0, { duration: 420, easing: Easing.out(Easing.cubic) }, (finished) => {
      if (finished) scheduleOnRN(setGone, true);
    }));
    return () => { played = true; };
  }, [gone, rise, veil]);

  const veilStyle = useAnimatedStyle(() => ({ opacity: veil.value }));
  const coreStyle = useAnimatedStyle(() => ({ transform: [{ scale: rise.value }] }));

  if (gone || reduce) return null;
  const lines = [
    demo ? tr("No server connected: demonstration") : tr("Server {host}", { host: SERVER_HOST ?? "" }),
    tr("Server contract: {n} routes", { n: serverRoutes.length }),
    status === "booting" ? tr("Reading this phone's secure storage") : status === "signedOut" ? tr("Sign-in required") : status === "locked" ? tr("Locked") : demo ? tr("Actions off") : tr("Session restored"),
  ];
  return (
    <Animated.View style={[StyleSheet.absoluteFill, veilStyle]}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={tr("Skip")}
        onPress={() => { played = true; setGone(true); }}
        className="flex-1 items-center justify-center bg-background px-margin"
      >
        <Backdrop />
        <Animated.View style={coreStyle}><Orb state="thinking" size={232} /></Animated.View>
        <T variant="display" className="mt-group text-[44px] leading-[52px] tracking-[10px]">TRI</T>
        <View className="mt-group min-h-[96px] items-start gap-stack">
          {lines.map((line, index) => (
            <Animated.View key={index} entering={FadeIn.delay(350 + index * 380).duration(260)}>
              <Pill text={line} tone={index === 0 && demo ? "accent" : "neutral"} />
            </Animated.View>
          ))}
        </View>
      </Pressable>
    </Animated.View>
  );
}
