import { router } from "expo-router";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { impact } from "@/lib/haptics";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { signalWords } from "@/lib/tri/voice";
import { useWatch } from "@/lib/tri/WatchProvider";

import { ActionButton } from "./Buttons";
import { Backdrop } from "./Hud";
import { Orb } from "./Orb";
import { Pill } from "./Pill";
import { T } from "./T";

/**
 * APEX asking for the owner, like an incoming call: it takes the whole screen while TRI is open and unlocked. It
 * only points at a screen. Nothing is approved, sent or changed from here.
 */
export function CallScreen() {
  const { calling, dismissCall } = useWatch();
  const { status } = useTri();
  const insets = useSafeAreaInsets();
  const id = calling?.id;
  useEffect(() => { if (id) impact(); }, [id]);
  if (!calling || status !== "active") return null;
  const urgent = calling.level === "critical";
  const test = calling.id === "test";
  return (
    <Animated.View entering={FadeIn.duration(220)} style={StyleSheet.absoluteFill} accessibilityViewIsModal accessibilityLiveRegion="assertive">
      <View className="flex-1 bg-background px-margin" style={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}>
        <Backdrop />
        <View className="flex-1 items-center justify-center">
          <Orb state={urgent ? "error" : "speaking"} size={196} />
          <T variant="caption" className="mt-group font-semi uppercase tracking-[2px] text-primary">APEX is calling</T>
          <View className="mt-stack"><Pill text={test ? "Test" : urgent ? "Urgent" : "Needs you"} tone={urgent ? "bad" : "accent"} /></View>
          <T variant="display" className="mt-inset text-center" accessibilityRole="header">{signalWords(calling)}</T>
          {calling.detail ? <T variant="body" className="mt-stack text-center">{tr(calling.detail, calling.detailParams)}</T> : null}
          <T variant="caption" className="mt-stack text-center">{tr("Source: {source}", { source: tr(calling.source) })}</T>
        </View>
        <View className="w-full max-w-[420px] gap-item self-center">
          {test ? null : <ActionButton label="Show me" onPress={() => { const route = calling.route; dismissCall(); router.navigate(route as never); }} />}
          <ActionButton label={test ? "Close" : "Not now"} kind={test ? "primary" : "quiet"} onPress={dismissCall} />
          <T variant="caption" className="text-center">{test ? "Nothing was sent or changed." : "It stays on Home until you deal with it."}</T>
        </View>
      </View>
    </Animated.View>
  );
}
