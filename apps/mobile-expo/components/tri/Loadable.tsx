import type { ReactNode } from "react";
import { View } from "react-native";

import { describeError } from "@/lib/tri/errors";
import { ago } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import type { Resource } from "@/lib/tri/useResource";

import { ActionButton } from "./Buttons";
import { Pill } from "./Pill";
import { T } from "./T";

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <View className="overflow-hidden rounded-card bg-card px-inset" accessibilityLabel={tr("Loading")}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} className="min-h-[56px] justify-center gap-stack py-item">
          <View className="h-[12px] w-[55%] rounded-full bg-muted" />
          <View className="h-[10px] w-[80%] rounded-full bg-muted opacity-60" />
        </View>
      ))}
    </View>
  );
}

export function ErrorBlock({ resource }: { resource: Pick<Resource<unknown>, "error" | "refresh" | "refreshing"> }) {
  if (!resource.error) return null;
  const { title, next } = describeError(resource.error);
  const label = resource.error.kind === "offline" ? "Offline" : resource.error.kind === "unauthorized" ? "Not authorised" : "Failed";
  return (
    <View className="rounded-card border-hairline border-border px-inset py-inset">
      <Pill text={label} tone={resource.error.kind === "offline" ? "neutral" : "bad"} />
      <T variant="label" className="mt-stack">{title}</T>
      <T variant="caption" className="mt-inline">{next}</T>
      {resource.error.code ? <T variant="caption" className="mt-inline" selectable>{tr("Server code {code}", { code: resource.error.code })}</T> : null}
      {resource.error.requestId ? <T variant="caption" className="mt-inline" selectable>{tr("Reference {id}", { id: resource.error.requestId })}</T> : null}
      <ActionButton label="Try again" kind="quiet" busy={resource.refreshing} onPress={resource.refresh} className="mt-item" />
    </View>
  );
}

/** Saved copy shown because the latest request failed. */
export function StaleNote({ resource }: { resource: Pick<Resource<unknown>, "stale" | "savedAt" | "error"> }) {
  if (!resource.stale || !resource.savedAt) return null;
  return (
    <View className="mb-item flex-row items-center gap-stack">
      <Pill text={resource.error?.kind === "offline" ? "Offline" : "Not updated"} tone="warn" />
      <T variant="caption" className="flex-1">{tr("Saved copy from {when}. It may be out of date.", { when: ago(resource.savedAt) })}</T>
    </View>
  );
}

/** Loading, failed, saved-copy and loaded states for one server read. */
export function Loadable<T>({ resource, rows, children }: {
  resource: Resource<T>; rows?: number; children: (data: T) => ReactNode;
}) {
  if (resource.data !== null) {
    return (
      <View>
        <StaleNote resource={resource} />
        {children(resource.data)}
      </View>
    );
  }
  if (resource.error) return <ErrorBlock resource={resource} />;
  return <Skeleton rows={rows} />;
}

export function EmptyLine({ text }: { text: string }) {
  return (
    <View className="rounded-card border-hairline border-border px-inset py-inset">
      <T variant="caption">{text}</T>
    </View>
  );
}
