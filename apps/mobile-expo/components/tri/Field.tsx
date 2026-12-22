import { TextInput, type TextInputProps, View } from "react-native";

import { useThemeColors } from "@/lib/theme";
import { tr } from "@/lib/tri/i18n";
import { cn } from "@/lib/utils";

import { T } from "./T";

export function Field({ label, problem, className, multiline, placeholder, ...props }: TextInputProps & { label: string; problem?: string | null }) {
  const colors = useThemeColors();
  return (
    <View className={className}>
      <T variant="caption" className="mb-stack">{label}</T>
      <TextInput
        accessibilityLabel={tr(label)}
        placeholder={placeholder ? tr(placeholder) : undefined}
        placeholderTextColor={colors.mutedForeground}
        multiline={multiline}
        className={cn("min-h-[52px] rounded-control bg-input px-inset py-item font-sans text-[17px] text-foreground", multiline && "min-h-[96px]")}
        style={multiline ? { textAlignVertical: "top" } : undefined}
        {...props}
      />
      {problem ? <T variant="caption" className="mt-inline text-destructive">{problem}</T> : null}
    </View>
  );
}
