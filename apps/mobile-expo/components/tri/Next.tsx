import { router } from "expo-router";
import { View } from "react-native";

import { tr } from "@/lib/tri/i18n";
import type { Proposal } from "@/lib/tri/proposals";
import { signalWords } from "@/lib/tri/voice";
import { useWatch } from "@/lib/tri/WatchProvider";

import { ActionButton } from "./Buttons";
import { Brackets } from "./Hud";
import { Skeleton } from "./Loadable";
import { Pill } from "./Pill";
import { T } from "./T";

const words = (p: Proposal) => (p.raw ? p.title : tr(p.title, p.params));
/** Opens APEX with the question written in the message box. The owner sends it, changes it or deletes it. */
const askApex = (p: Proposal) => router.navigate({ pathname: "/apex", params: { ask: p.ask } });

/**
 * The one thing to do next, so the owner never has to work it out: what needs them most, otherwise what APEX
 * proposes, otherwise nothing. It is the first signal of the watch or the first proposal, never something new.
 */
export function NextStep() {
  const { signals, proposals, pending } = useWatch();
  const need = signals.find((s) => s.level !== "normal") ?? null;
  const proposal = need ? null : proposals[0] ?? null;
  return (
    <View className="overflow-hidden rounded-card border-hairline border-border bg-card px-inset py-inset" accessibilityLiveRegion="polite">
      {need ? <Brackets /> : null}
      <T variant="caption" className="font-semi uppercase tracking-[1.6px] text-primary">Your next step</T>
      {pending ? <Skeleton rows={1} /> : need ? (
        <View>
          <View className="mt-stack"><Pill text={need.level === "critical" ? "Urgent" : "Needs you"} tone={need.level === "critical" ? "bad" : "accent"} /></View>
          <T variant="heading" className="mt-stack">{signalWords(need)}</T>
          {need.detail ? <T variant="caption" className="mt-inline">{tr(need.detail, need.detailParams)}</T> : null}
          <ActionButton label="Show me" className="mt-inset" onPress={() => router.push(need.route as never)} />
        </View>
      ) : proposal ? (
        <View>
          <View className="mt-stack"><Pill text="APEX proposes" tone="accent" /></View>
          <T variant="heading" className="mt-stack">{words(proposal)}</T>
          {proposal.detail ? <T variant="caption" className="mt-inline">{proposal.detail}</T> : null}
          <ActionButton label="Talk it through with APEX" icon="mic" className="mt-inset" onPress={() => askApex(proposal)} />
          <T variant="caption" className="mt-stack">Nothing happens until you say so.</T>
        </View>
      ) : (
        <View>
          <T variant="heading" className="mt-stack">Nothing needs you right now</T>
          <T variant="caption" className="mt-inline">APEX keeps watching and will speak up when something does.</T>
        </View>
      )}
    </View>
  );
}

/** What APEX puts forward, each in the server's own words, with where to look and a way to ask about it. */
export function ProposalsPanel() {
  const { proposals } = useWatch();
  if (proposals.length === 0) {
    return (
      <View className="rounded-card border-hairline border-border px-inset py-inset">
        <T variant="caption">APEX has nothing to propose right now. Proposals come from its briefing, from the next milestone and from what it has learned.</T>
      </View>
    );
  }
  return (
    <View className="overflow-hidden rounded-card border-hairline border-border bg-card">
      {proposals.map((p, index) => (
        <View key={p.id} className={index === proposals.length - 1 ? "px-inset py-inset" : "border-b-hairline border-border px-inset py-inset"}>
          <T variant="label">{words(p)}</T>
          {p.detail ? <T variant="caption" className="mt-inline">{p.detail}</T> : null}
          <T variant="caption" className="mt-inline">{tr("From: {source}", { source: tr(p.source) })}</T>
          <View className="mt-item flex-row gap-item">
            {p.route ? <ActionButton label="Open" kind="quiet" className="flex-1" accessibilityLabel={`${tr("Open")}: ${words(p)}`} onPress={() => router.push(p.route as never)} /> : null}
            <ActionButton label="Ask APEX" kind="quiet" className="flex-1" accessibilityLabel={`${tr("Ask APEX")}: ${words(p)}`} onPress={() => askApex(p)} />
          </View>
        </View>
      ))}
    </View>
  );
}
