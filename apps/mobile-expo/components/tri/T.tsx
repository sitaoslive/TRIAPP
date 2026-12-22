import { Text as RNText, type TextProps } from "react-native";

import { translate } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { cn } from "@/lib/utils";

type Variant = "display" | "title" | "heading" | "body" | "label" | "caption" | "quote" | "figure";

// Archivo ExtraBold for editorial headings, Inter for everything read or pressed, Cormorant italic for quotations.
const styles: Record<Variant, string> = {
  display: "font-display text-[34px] leading-[40px] tracking-[-0.6px] text-foreground",
  title: "font-display text-[22px] leading-[28px] tracking-[-0.3px] text-foreground",
  figure: "font-display text-[28px] leading-[34px] tracking-[-0.4px] text-foreground",
  heading: "font-semi text-[17px] leading-[22px] text-foreground",
  body: "font-sans text-[17px] leading-[24px] text-foreground",
  label: "font-medium text-[15px] leading-[20px] text-foreground",
  caption: "font-sans text-[13px] leading-[18px] text-muted-foreground",
  quote: "font-quote text-[22px] leading-[28px] text-foreground",
};

/**
 * Text written in English in the code is shown in the owner's language when the phrase has a translation.
 * Server words (names, summaries) have no entry and are shown exactly as the server sent them.
 */
// Text follows the owner's text-size setting. Headlines stop growing earlier than reading text so one word still fits a line.
const maxScale: Record<Variant, number> = { display: 1.4, title: 1.6, figure: 1.5, heading: 1.8, body: 2, label: 2, caption: 2, quote: 1.6 };

export function T({ variant = "body", className, children, ...props }: TextProps & { variant?: Variant }) {
  const { language } = useTri();
  return (
    <RNText className={cn(styles[variant], className)} maxFontSizeMultiplier={maxScale[variant]} {...props}>
      {typeof children === "string" ? translate(language, children) : children}
    </RNText>
  );
}
