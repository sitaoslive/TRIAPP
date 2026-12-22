import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ActionButton, Backdrop, Orb, Pill, T } from "@/components/tri";
import { readable } from "@/lib/layout";
import { asTriError, describeError, type TriError } from "@/lib/tri/errors";
import { tr } from "@/lib/tri/i18n";
import { SERVER_HOST } from "@/lib/tri/mode";
import { type Language, useTri } from "@/lib/tri/TriProvider";

const field = "min-h-[52px] rounded-control bg-input px-inset font-sans text-[17px] text-foreground";

export default function SignInScreen() {
  const { signIn, notice, env, reachable } = useTri();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TriError | null>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  const ready = email.trim().length > 3 && password.length > 0;
  const problem = error ? describeError(error) : null;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await signIn({ email, password });
    } catch (failure) {
      setError(asTriError(failure));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View className="flex-1 bg-background">
      <Backdrop />
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: insets.top + 32, paddingBottom: insets.bottom + 32 }}
      >
        <View className="items-start">
          <Orb state={reachable === false ? "offline" : busy ? "thinking" : "idle"} size={148} />
        </View>
        <T variant="display" className="mt-group text-[56px] leading-[66px] tracking-[-1.5px]" accessibilityRole="header">TRI</T>
        <T variant="quote" className="mt-inline text-muted-foreground">Trinity Apex Omni</T>
        <T variant="body" className="mt-item text-muted-foreground">Private. Sign in as the owner to continue.</T>
        {env === "sandbox" ? <Pill text="Sandbox build" tone="neutral" className="mt-item" /> : null}

        {notice ? (
          <View className="mt-group rounded-control border-hairline border-border px-inset py-item">
            <T variant="label">{notice}</T>
          </View>
        ) : null}

        <View className="mt-group gap-item">
          <View>
            <T variant="caption" className="mb-stack">Email</T>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              keyboardType="email-address"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              accessibilityLabel={tr("Email")}
              className={field}
            />
          </View>
          <View>
            <T variant="caption" className="mb-stack">Password</T>
            <TextInput
              ref={passwordRef}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
              accessibilityLabel={tr("Password")}
              className={field}
            />
          </View>
        </View>

        {problem ? (
          <View className="mt-item rounded-control border-hairline border-destructive px-inset py-item" accessibilityLiveRegion="polite">
            <T variant="label" className="text-destructive">
              {error?.kind === "unauthenticated" ? "Email or password not accepted" : problem.title}
            </T>
            <T variant="caption" className="mt-inline">{error?.kind === "unauthenticated" ? "Check them and try again." : problem.next}</T>
          </View>
        ) : null}

        <ActionButton label="Sign in" busy={busy} disabled={!ready} onPress={submit} className="mt-group" />
        <T variant="caption" className="mt-item">
          Your password is sent only to the TRI server and is never stored on the phone. The session lasts 15 minutes and renews while the app is open.
        </T>
        {SERVER_HOST ? <T variant="caption" className="mt-stack">{tr("Server set by this build: {host}", { host: SERVER_HOST })}</T> : null}
      </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}
