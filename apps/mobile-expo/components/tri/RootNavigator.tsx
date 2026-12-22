import { router, Stack, useRootNavigationState } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { platformStackOptions } from "@/components/native/stackOptions";
import { useThemeColors } from "@/lib/theme";
import { tr } from "@/lib/tri/i18n";
import { linkHold } from "@/lib/tri/deepLinks";
import { destinations } from "@/lib/tri/destinations";
import { useTri } from "@/lib/tri/TriProvider";

import { ActionButton } from "./Buttons";
import { Boot } from "./Boot";
import { CallScreen } from "./Call";
import { Orb } from "./Orb";
import { T } from "./T";

/** Shown over everything until the owner proves it is them. The session token is never used while locked. */
function LockScreen() {
  const { unlock, signOut } = useTri();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <View className="absolute inset-0 items-center justify-center bg-background px-margin" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <Orb state="idle" size={132} />
      <T variant="display" className="mt-group text-center">TRI is locked</T>
      <T variant="caption" className="mt-stack text-center">Unlock with your fingerprint, face or device PIN.</T>
      {failed ? <T variant="caption" className="mt-stack text-center text-destructive">That did not work. Try again.</T> : null}
      <View className="mt-group w-full max-w-[420px] gap-item">
        <ActionButton
          label="Unlock"
          icon="lock.open"
          busy={busy}
          onPress={async () => { setBusy(true); const ok = await unlock(); setBusy(false); setFailed(!ok); }}
        />
        <ActionButton label="Sign out" kind="quiet" onPress={() => void signOut()} />
      </View>
    </View>
  );
}

/** Opens a link or alert that arrived while the app was locked, once the owner is in. Signing out forgets it. */
function LinkRelease() {
  const { status } = useTri();
  const ready = useRootNavigationState()?.key != null;
  useEffect(() => {
    linkHold.setOpen(status === "active");
    if (status === "signedOut") { linkHold.drop(); return; }
    if (status !== "active" || !ready) return;
    const route = linkHold.take();
    if (route) router.navigate(route as never);
  }, [status, ready]);
  return null;
}

export function RootNavigator() {
  const { status } = useTri();
  const colors = useThemeColors();
  if (status === "booting") return <View className="flex-1 bg-background"><Boot /></View>;
  const signedIn = status !== "signedOut";
  return (
    <View className="flex-1 bg-background">
      <Stack
        screenOptions={{
          ...platformStackOptions,
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.foreground,
          headerTitleStyle: { fontFamily: "Inter_600SemiBold", color: colors.foreground },
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
        }}
      >
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="search" options={{ headerShown: true, title: tr("Search") }} />
          <Stack.Screen name="studio/new" options={{ headerShown: true, title: tr("New creative project") }} />
          <Stack.Screen name="studio/[id]" options={{ headerShown: true, title: tr("Creative project") }} />
          <Stack.Screen name="studio/asset/[assetId]" options={{ headerShown: true, title: tr("File review") }} />
          <Stack.Screen name="business/[id]" options={{ headerShown: true, title: tr("Business") }} />
          <Stack.Screen name="prospect/[id]" options={{ headerShown: true, title: tr("Prospect") }} />
          <Stack.Screen name="mission/[id]" options={{ headerShown: true, title: tr("Mission") }} />
          {destinations.map((d) => (
            <Stack.Screen key={d.route} name={d.route.slice(1)} options={{ headerShown: true, title: tr(d.title) }} />
          ))}
        </Stack.Protected>
      </Stack>
      <LinkRelease />
      <CallScreen />
      {status === "locked" ? <LockScreen /> : null}
      <Boot />
    </View>
  );
}
