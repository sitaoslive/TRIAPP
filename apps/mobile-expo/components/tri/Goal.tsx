import { router } from "expo-router";
import { View } from "react-native";

import { dateTime, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import type { Change } from "@/lib/tri/snapshot";
import { useWatch } from "@/lib/tri/WatchProvider";

import { Group, Row } from "./Blocks";
import { Brackets, Meter } from "./Hud";
import { Skeleton } from "./Loadable";
import { Pill, type Tone } from "./Pill";
import { T } from "./T";

const MISSING: Record<string, string> = {
  Milestones: "The server did not send its milestones, so the next milestone and the progress cannot be shown.",
  Readiness: "The server did not send its readiness judgement, so a blocked area cannot be ruled out.",
  "Release gate": "The server did not send its release gate, so what holds it back cannot be shown.",
};

/** A share of the goal as a percentage, without rounding a small real amount down to nothing. */
const shareLabel = (share: number) => (share <= 0 ? "0%" : share < 0.0001 ? "under 0.01%" : `${(share * 100).toFixed(share < 0.1 ? 2 : 1).replace(/\.?0+$/, "")}%`);

/**
 * The path to the owner's goal: the next milestone the server has not marked reached, how far verified profit is
 * from the USD 500,000 goal, and the one thing in the way. Every figure is the server's; a reading that did not
 * arrive is named, never filled in.
 */
export function GoalPanel() {
  const { goal, wealth, readiness, gate } = useWatch();
  const waiting = [wealth, readiness, gate].every((r) => r.data === null && !r.error);
  const saved = [wealth, readiness, gate].some((r) => r.stale);
  const at = wealth.data?.report.generatedAt;
  return (
    <View className="overflow-hidden rounded-card border-hairline border-border bg-card">
      {goal.next || goal.blocker ? <Brackets /> : null}
      <View className="px-inset pt-inset">
        <T variant="caption" className="font-semi uppercase tracking-[1.6px] text-primary">Path to the goal</T>
        <T variant="caption" className="mt-[2px]">
          {saved ? tr("A saved copy: the server could not be reached just now.") : at ? tr("From the server's verified ledger, {when}.", { when: dateTime(at) }) : tr("From the server's own milestones, readiness and release gate.")}
        </T>
      </View>
      {waiting ? <Skeleton rows={3} /> : (
        <View>
          {goal.total !== null ? (
            goal.next ? (
              <Row
                title={goal.next.label} detail={tr("Next milestone · {a} of {b} reached", { a: goal.reached ?? 0, b: goal.total })}
                value={tr("{gap} to go", { gap: money(goal.next.remainingGapCents) })} status={goal.next.aspirationalOnly ? "Goal only" : undefined} tone="neutral"
                onPress={() => router.push("/wealth")}
              />
            ) : <Row title="Every milestone the server lists is reached" detail={tr("{a} of {b} reached", { a: goal.reached ?? 0, b: goal.total })} onPress={() => router.push("/wealth")} />
          ) : null}
          {goal.goal ? (
            <View>
              <Meter name={tr("Toward USD 500,000 a month")} done={Math.max(0, goal.goal.profitCents)} of={goal.goal.targetCents} value={shareLabel(goal.goal.share)} />
              <View className="border-b-hairline border-border px-inset pb-item">
                <T variant="caption">{tr("{now} verified so far. USD 500,000 a month is your goal, not a forecast and not a result.", { now: money(goal.goal.profitCents) })}</T>
              </View>
            </View>
          ) : goal.total !== null ? (
            <View className="border-b-hairline border-border px-inset py-item">
              <Pill text="Not available" tone="neutral" />
              <T variant="caption" className="mt-inline">The server's milestone list has no USD 500,000 milestone, so progress toward it is not shown.</T>
            </View>
          ) : null}
          {goal.blocker ? (
            <Row
              title={goal.blocker.raw ? goal.blocker.title : tr(goal.blocker.title, goal.blocker.params)}
              detail={`${tr(goal.blocker.why)} ${tr("From: {source}", { source: tr(goal.blocker.source) })}`}
              status="In the way first" tone="warn" last={goal.missing.length === 0 && goal.others.length === 0} onPress={() => router.push(goal.blocker!.route as never)}
            />
          ) : goal.missing.length === 0 ? <Row title="The server reports nothing in the way" last /> : null}
          {goal.others.length > 0 ? (
            <View className={goal.missing.length === 0 ? "px-inset py-item" : "border-b-hairline border-border px-inset py-item"}>
              <T variant="caption" className="font-semi text-foreground">{tr(goal.others.length === 1 ? "Also in the way: 1 more" : "Also in the way: {n} more", { n: goal.others.length })}</T>
              {goal.others.slice(0, 3).map((b, index) => (
                <T key={`${b.source}-${index}`} variant="caption" className="mt-inline">{`${index + 2}. ${b.raw ? b.title : tr(b.title, b.params)}`}</T>
              ))}
              <T variant="caption" className="mt-stack">Order: what TRIAPP marks blocked, then what fails its release checks, then what it has not checked yet, then the step it recommends.</T>
            </View>
          ) : null}
          {goal.missing.map((name, index) => (
            <View key={name} className={index === goal.missing.length - 1 ? "px-inset py-item" : "border-b-hairline border-border px-inset py-item"}>
              <Pill text={tr("Not available: {name}", { name: tr(name) })} tone="neutral" />
              <T variant="caption" className="mt-inline">{tr(MISSING[name] ?? "This reading did not arrive.")}</T>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const TONE: Record<Change["tone"], Tone> = { good: "good", bad: "bad", neutral: "neutral" };
const WORD: Record<Change["tone"], string> = { good: "Better", bad: "Worse", neutral: "Changed" };
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" });

/** What differs from the last earlier day this phone has readings for. Compares readings only; it explains nothing. */
export function MovedPanel() {
  const { moved } = useWatch();
  if (moved.since === null) {
    return (
      <View className="rounded-card border-hairline border-border px-inset py-inset">
        <T variant="caption">This is the first day TRI has readings on this phone, so there is no earlier day to compare with. From tomorrow, what changed is listed here.</T>
      </View>
    );
  }
  return (
    <View>
      <T variant="caption" className="mb-item">{tr("Compared with {day}, the last earlier day TRI was open on this phone.", { day: dayLabel(moved.since) })}</T>
      {moved.changes.length === 0 ? (
        <View className="rounded-card border-hairline border-border px-inset py-inset">
          <Pill text="Nothing moved" tone="neutral" />
          <T variant="caption" className="mt-stack">Verified money, milestones, readiness, the release gate, marketplaces, print packages and waiting decisions all read the same as then.</T>
        </View>
      ) : (
        <Group>
          {moved.changes.map((c, index) => (
            <Row
              key={c.id} title={tr(c.title, c.params && typeof c.params.cents === "number" ? { ...c.params, amount: money(c.params.cents) } : c.params)}
              status={`${tr(WORD[c.tone])} · ${tr(c.source)}`} tone={TONE[c.tone]} last={index === moved.changes.length - 1} onPress={() => router.push(c.route as never)}
            />
          ))}
        </Group>
      )}
    </View>
  );
}
