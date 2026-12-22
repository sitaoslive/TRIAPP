import { SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { humanize, text as asText, UNKNOWN } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { ticket as findTicket } from "@/lib/tri/tickets";
import { useTri } from "@/lib/tri/TriProvider";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

import { Pill, type Tone, toneFor } from "./Pill";
import { T } from "./T";

export function Section({ title, note, action, children, className }: {
  title: string; note?: string; action?: { label: string; onPress: () => void }; children: ReactNode; className?: string;
}) {
  return (
    <View className={cn("mt-group", className)}>
      <View className="mb-item">
        <View className="min-h-[24px] flex-row items-center gap-stack">
          <View className="h-[12px] w-[2px] rounded-full bg-primary" />
          <T variant="caption" className="font-semi uppercase tracking-[1.6px] text-foreground">{title}</T>
          <View className="h-hairline flex-1 bg-border" />
          {action ? (
            <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={12} className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60">
              <T variant="label" className="text-primary">{action.label}</T>
            </Pressable>
          ) : null}
        </View>
        {note ? <T variant="caption" className="mt-inline">{note}</T> : null}
      </View>
      {children}
    </View>
  );
}

/** Rows of one list share a graphite surface, separated by hairlines that stop at the text edge. */
export function Group({ children, className }: { children: ReactNode; className?: string }) {
  return <View className={cn("overflow-hidden rounded-card border-hairline border-border bg-card", className)}>{children}</View>;
}

export function Row({ title, detail, value, status, tone, onPress, last, icon }: {
  title: string; detail?: string | null; value?: string | null; status?: string | null; tone?: Tone;
  onPress?: () => void; last?: boolean; icon?: Parameters<typeof symbolProps>[0];
}) {
  const colors = useThemeColors();
  const body = (
    <View className="flex-row items-center gap-item px-inset">
      {icon ? <SymbolView {...symbolProps(icon)} size={20} tintColor={colors.mutedForeground} /> : null}
      <View className={cn("min-h-[56px] flex-1 flex-row items-center gap-item py-item", !last && "border-b-hairline border-border")}>
        <View className="flex-1">
          <T variant="label">{title}</T>
          {detail ? <T variant="caption" className="mt-[2px]">{detail}</T> : null}
          {status ? <Pill text={humanize(status)} tone={tone ?? toneFor(status)} className="mt-[6px]" /> : null}
        </View>
        {value !== undefined ? (
          <T variant="label" className={cn("max-w-[52%] text-right", value === null || value === UNKNOWN ? "text-muted-foreground" : "text-foreground")}>
            {value ?? UNKNOWN}
          </T>
        ) : null}
        {onPress ? <SymbolView {...symbolProps("chevron.right")} size={14} tintColor={colors.mutedForeground} /> : null}
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="active:bg-secondary">{body}</Pressable>
  );
}

/** A number the owner came for, with where it comes from. Missing data reads UNKNOWN. */
export function Fact({ label, value, source, className, own }: {
  label: string; value: string; source?: string; className?: string;
  /** A fact about this app itself, not a figure from the server. */
  own?: boolean;
}) {
  const { demo } = useTri();
  // In demo mode no figure is verified by anything, so the source line says so whatever the screen passed.
  if (demo && source && !own) source = "Synthetic";
  return (
    <View className={cn("flex-1 rounded-control border-hairline border-border bg-card px-item py-item", className)}>
      <T className="font-semi text-[11px] uppercase leading-[14px] tracking-[1.6px] text-muted-foreground" numberOfLines={2}>{label}</T>
      <T variant="figure" className={cn("mt-inline", value === UNKNOWN && "text-[15px] tracking-normal text-muted-foreground")} style={{ fontVariant: ["tabular-nums"] }} adjustsFontSizeToFit numberOfLines={1}>{value}</T>
      {source ? <T variant="caption" className="mt-inline">{source}</T> : null}
    </View>
  );
}

/** Where a figure comes from and when: every operational item carries one. */
export function Evidence({ source, at, workspace, basis }: { source: string; at?: string | null; workspace?: string | null; basis?: string }) {
  const { demo } = useTri();
  const parts = [tr(demo ? "Synthetic" : (basis ?? "")), tr(source), workspace, at].filter(Boolean);
  return <T variant="caption" className="mt-stack">{parts.join(" · ")}</T>;
}

/** Something the specification asks for that the server (or this build) cannot do yet, said plainly. */
export function Unavailable({ title, reason, next, ticket }: { title: string; reason: string; next?: string; ticket?: string }) {
  const found = ticket ? findTicket(ticket) : undefined;
  return (
    <View className="rounded-card border-hairline border-dashed border-border px-inset py-inset">
      <Pill text="Not available" tone="neutral" />
      <T variant="label" className="mt-stack">{title}</T>
      <T variant="caption" className="mt-inline">{reason}</T>
      {next ? <T variant="caption" className="mt-inline text-foreground">{tr("Next step: {next}", { next: tr(next) })}</T> : null}
      {found ? <T variant="caption" className="mt-inline">{tr("Ticket {id} · {owner}", { id: found.id, owner: tr(found.owner) })}</T> : null}
    </View>
  );
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Server fields shown as they are, with readable names: no value is added, rounded or guessed. */
export function DataSheet({ data, omit = [] }: { data: Record<string, unknown>; omit?: string[] }) {
  const entries = Object.entries(data).filter(([key]) => !omit.includes(key));
  return (
    <Group>
      {entries.map(([key, value], index) => {
        let shown: string;
        if (Array.isArray(value)) shown = value.length === 0 ? "None" : value.every((v) => typeof v !== "object") ? value.join(", ") : `${value.length} items`;
        else if (isPlain(value)) shown = Object.entries(value).map(([k, v]) => `${humanize(k)}: ${isPlain(v) || Array.isArray(v) ? "…" : asText(v)}`).join("\n");
        else shown = asText(value);
        return <Row key={key} title={humanize(key)} value={shown} last={index === entries.length - 1} />;
      })}
    </Group>
  );
}
