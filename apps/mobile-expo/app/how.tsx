import { router } from "expo-router";
import { View } from "react-native";

import { ActionButton, Group, Pill, Row, Screen, Section, T } from "@/components/tri";
import { tr } from "@/lib/tri/i18n";
import { useAlertSettings } from "@/lib/tri/phoneAlerts";
import { useTri } from "@/lib/tri/TriProvider";
import { useWatch, WATCH_EVERY_MS } from "@/lib/tri/WatchProvider";

/** The whole app in four steps, in the owner's words, with what is switched on right now. */
export default function HowScreen() {
  const { demo } = useTri();
  const { signals, proposals } = useWatch();
  const settings = useAlertSettings();
  const needs = signals.filter((s) => s.level !== "normal").length;
  return (
    <Screen>
      <T variant="display" accessibilityRole="header">How TRI works</T>
      <T variant="caption" className="mt-inline">APEX does the watching and the preparing. You make the decisions. That is the whole idea.</T>

      <Section title="The four steps">
        <Group>
          <Row title="1. APEX watches" detail={tr("Every {n} seconds while TRI is open it reads your approvals, the briefing, the audit log, what is for sale, the marketplaces and the release checks.", { n: Math.round(WATCH_EVERY_MS / 1000) })} status={tr(needs === 1 ? "1 thing needs you now" : "{n} things need you now", { n: needs })} tone={needs > 0 ? "accent" : "good"} onPress={() => router.push("/notifications")} />
          <Row title="2. APEX proposes" detail="It tells you what it would do next and why, using its briefing, the next milestone and what it has learned." status={tr(proposals.length === 1 ? "1 proposal now" : "{n} proposals now", { n: proposals.length })} onPress={() => router.navigate("/")} />
          <Row title="3. You decide" detail="Anything that spends money, publishes or contacts someone waits for your Approve or Reject. You can look at what it is about first." onPress={() => router.push("/approvals")} />
          <Row title="4. TRI does it and shows the proof" detail="After you approve, TRI carries it out once and records it. The result is read back from the server before the app calls it done." last onPress={() => router.push("/missions")} />
        </Group>
      </Section>

      <Section title="How APEX reaches you">
        <Group>
          <Row title="It talks to you" detail="When TRI opens and when something new needs you." status={settings.speakUp ? "On" : "Off"} tone={settings.speakUp ? "good" : "neutral"} onPress={() => router.push("/notifications")} />
          <Row title="It takes over the screen, like a call" detail="For something new that needs you, while TRI is open." status={settings.callScreen ? "On" : "Off"} tone={settings.callScreen ? "good" : "neutral"} onPress={() => router.push("/notifications")} />
          <Row title="It lights the phone up" detail="A short alert with no details, and a reminder half an hour before a decision runs out." status={settings.enabled ? "On" : "Off"} tone={settings.enabled ? "good" : "neutral"} last onPress={() => router.push("/notifications")} />
        </Group>
      </Section>

      <Section title="What APEX never does by itself">
        <Group>
          <Row title="Spend money" detail="Every cost comes to you first, with the most it can cost." />
          <Row title="Publish, list or contact anyone" detail="Nothing leaves TRI without your approval." />
          <Row title="Change its own rules or prices" detail="A lesson it learned is a suggestion until you approve it." />
          <Row title="Report money that is not there" detail="Only verified sales count. A missing reading says Not available, never zero." last />
        </Group>
      </Section>

      <Section title="Where to look">
        <Group>
          <Row title="What we sell" detail="Every product and offer, its price and where it is sold." icon="bag" onPress={() => router.push("/selling")} />
          <Row title="What APEX has learned" detail="Lessons from real outcomes." icon="brain.head.profile" onPress={() => router.push("/learning")} />
          <Row title="Path to the goal" detail="The next milestone and what is in the way." icon="chart.pie" last onPress={() => router.push("/wealth")} />
        </Group>
      </Section>

      {demo ? <View className="mt-group"><Pill text="Demo mode: everything shown is a synthetic example" tone="accent" /></View> : null}
      <ActionButton label="Talk to APEX" icon="mic" className="mt-group" onPress={() => router.navigate({ pathname: "/apex", params: { talk: "1" } })} />
    </Screen>
  );
}
