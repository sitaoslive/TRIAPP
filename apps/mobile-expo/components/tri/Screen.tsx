import { router } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { readable } from "@/lib/layout";
import { space, useThemeColors } from "@/lib/theme";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";

import { ModeLine } from "./Banner";
import { IconButton } from "./Buttons";
import { Backdrop, VoiceButton } from "./Hud";
import { T } from "./T";

interface ScreenProps<Item> {
  /** A main destination with the bottom bar under it. */
  tab?: boolean;
  title?: string;
  subtitle?: string;
  children?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Content that grows with data: the list owns the scrolling and `children` become its header. */
  list?: { data: readonly Item[]; renderItem: (item: Item, index: number) => ReactElement; keyExtractor: (item: Item) => string; empty?: ReactElement };
  keyboard?: boolean;
  headerRight?: ReactNode;
  /** The floating "Talk to APEX" button is on every main destination except APEX itself. */
  noVoice?: boolean;
}

/** The workspace everything on screen belongs to, and whether the server is reachable. Always visible. */
export function ContextBar({ right }: { right?: ReactNode }) {
  const { workspace } = useTri();
  return (
    <View className="mb-item min-h-[44px] flex-row items-center justify-between gap-item">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("Workspace {name}. Change workspace", { name: workspace?.workspace.name ?? tr("none selected") })}
        onPress={() => router.navigate("/workspaces")}
        className="min-h-[44px] flex-1 justify-center active:opacity-60"
      >
        <T variant="caption" className="font-semi uppercase tracking-[1.4px] text-primary" numberOfLines={1}>
          {workspace?.workspace.name ?? "No workspace"}
        </T>
        <ModeLine className="mt-[2px]" />
      </Pressable>
      {right}
    </View>
  );
}

export function Screen<Item>({ tab, title, subtitle, children, refreshing, onRefresh, list, keyboard, headerRight, noVoice }: ScreenProps<Item>) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const clearance = useTabBarClearance();
  const top = tab ? (Platform.OS === "ios" ? space.item : insets.top + space.item) : space.inset;
  const voice = !!tab && !noVoice;
  const barHeight = Platform.OS === "ios" ? insets.bottom + 64 : clearance;
  const bottom = tab ? clearance + space.group + (voice ? 72 : 0) : insets.bottom + space.group;
  const content = { ...readable, paddingHorizontal: space.margin, paddingTop: top, paddingBottom: bottom };
  const refresh = onRefresh ? (
    <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} progressBackgroundColor={colors.card} />
  ) : undefined;

  const header = (
    <View>
      {tab ? (
        <ContextBar
          right={headerRight ?? <IconButton icon="magnifyingglass" label="Search" tone="surface" onPress={() => router.push("/search")} />}
        />
      ) : <ModeLine className="mb-item" />}
      {title ? <T variant="display" accessibilityRole="header">{title}</T> : null}
      {title ? (
        <View className="mt-stack flex-row items-center gap-stack">
          <View className="h-[2px] w-[28px] rounded-full bg-primary" />
          <View className="h-hairline flex-1 bg-border" />
        </View>
      ) : null}
      {subtitle ? <T variant="caption" className="mt-stack">{subtitle}</T> : null}
      {children}
    </View>
  );

  const body = list ? (
    <FlatList
      data={list.data}
      renderItem={({ item, index }) => list.renderItem(item, index)}
      keyExtractor={list.keyExtractor}
      ListHeaderComponent={header}
      ListEmptyComponent={list.empty}
      contentContainerStyle={content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={refresh}
      className="flex-1"
    />
  ) : (
    <ScrollView
      contentContainerStyle={content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={refresh}
      className="flex-1"
    >
      {header}
    </ScrollView>
  );

  const framed = (
    <View className="flex-1 bg-background">
      <Backdrop />
      {body}
      {voice ? (
        <VoiceButton
          onPress={() => router.navigate({ pathname: "/apex", params: { talk: "1" } })}
          style={{ right: space.margin, bottom: barHeight + space.inset }}
        />
      ) : null}
    </View>
  );

  if (!keyboard) return framed;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      {framed}
    </KeyboardAvoidingView>
  );
}
