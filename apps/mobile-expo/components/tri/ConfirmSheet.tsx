import { type ReactNode, useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useThemeColors } from "@/lib/theme";
import { describeError, type TriError } from "@/lib/tri/errors";
import { tr } from "@/lib/tri/i18n";

import { ActionButton } from "./Buttons";
import { T } from "./T";

/**
 * The last step before anything consequential is sent. It states what will happen, takes the reason the server
 * requires, and reports the server's answer: nothing is shown as done until the server confirms it.
 */
export function ConfirmSheet({ visible, title, consequence, confirmLabel, danger, reasonLabel, children, busy, error, onConfirm, onClose }: {
  visible: boolean; title: string; consequence: string; confirmLabel: string; danger?: boolean;
  /** When set, a written reason is required (the server rejects an empty one). */
  reasonLabel?: string; children?: ReactNode; busy: boolean; error: TriError | null;
  onConfirm: (reason: string) => void; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const [reason, setReason] = useState("");
  useEffect(() => { if (visible) setReason(""); }, [visible]);
  const problem = error ? describeError(error) : null;
  const ready = !reasonLabel || reason.trim().length > 0;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityRole="button" accessibilityLabel={tr("Close")} onPress={busy ? undefined : onClose} className="flex-1 bg-black/70" />
        <View className="rounded-t-hero border-t-hairline border-border bg-card" style={{ paddingBottom: insets.bottom + 16 }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 12 }}>
            <T variant="title">{title}</T>
            <T variant="body" className="text-muted-foreground">{consequence}</T>
            {children}
            {reasonLabel ? (
              <View>
                <T variant="caption" className="mb-stack">{reasonLabel}</T>
                <TextInput
                  value={reason}
                  onChangeText={setReason}
                  placeholder={tr("Write the reason")}
                  placeholderTextColor={colors.mutedForeground}
                  multiline
                  accessibilityLabel={tr(reasonLabel)}
                  className="min-h-[72px] rounded-control bg-input px-inset py-item font-sans text-[17px] text-foreground"
                  style={{ textAlignVertical: "top" }}
                />
              </View>
            ) : null}
            {problem ? (
              <View className="rounded-control border-hairline border-destructive px-inset py-item">
                <T variant="label" className="text-destructive">{problem.title}</T>
                <T variant="caption" className="mt-inline">{problem.next}</T>
                {error && (error.kind === "timeout" || error.kind === "offline") ? (
                  <T variant="caption" className="mt-inline text-foreground">
                    The outcome is unknown: the request may still have reached the server. Close this and refresh before sending it again.
                  </T>
                ) : null}
              </View>
            ) : null}
            <ActionButton label={confirmLabel} kind={danger ? "danger" : "primary"} busy={busy} disabled={!ready} onPress={() => onConfirm(reason.trim())} />
            <ActionButton label="Cancel" kind="quiet" disabled={busy} onPress={onClose} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
