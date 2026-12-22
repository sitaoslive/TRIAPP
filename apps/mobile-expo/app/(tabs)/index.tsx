import { router } from "expo-router";
import { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";

import {
  ActionButton, Banner, Clock, EmptyLine, Evidence, Fact, GoalPanel, Group, Loadable, MovedPanel, NextStep, Orb, ORB_LABEL, type OrbState, Pill, ProposalsPanel, Readout, Records, Row, Screen, Section, T, WatchPanel, WorkspaceGate,
} from "@/components/tri";
import { useEntrance } from "@/lib/motion";
import { dateTime, greeting, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";
import { useWatch } from "@/lib/tri/WatchProvider";

const notes = (alerts: { severity: string; kind: string; message: string }[] | undefined) =>
  (alerts ?? []).filter((a) => a.severity !== "critical" && a.severity !== "warning");

function Today({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const { api, language, reachable, demo } = useTri();
  const calendar = useResource(`calendar:${workspaceId}`, (signal) => api.calendarEvents(workspaceId, { signal }));
  // The same readings APEX keeps watch over: one set of requests feeds both this screen and the watch.
  const { briefing, approvals, integrations, audit, heartbeats, checkNow, mood } = useWatch();
  // The technical readings stay one tap away, so the first screen holds only what the owner acts on.
  const [more, setMore] = useState(false);
  const waiting = approvals.data?.approvals.filter((a) => a.status === "pending").length ?? null;
  // Tablets, foldables and a phone on its side: the core sits beside the briefing instead of above it.
  const wide = useWindowDimensions().width >= 700;
  const now = new Date();
  const enter = useEntrance("home");

  return (
    <Screen
      tab
      title={greeting(now, language)}
      subtitle={now.toLocaleDateString(language === "es" ? "es" : "en", { weekday: "long", day: "numeric", month: "long" })}
      refreshing={briefing.refreshing}
      onRefresh={checkNow}
    >
      {demo ? (
        <Banner
          className="mt-item" tone="demo" label="Demo mode"
          title="Everything on screen is synthetic"
          detail="This build is not connected to a TRI server. Figures are examples, not results, and every action is switched off."
        />
      ) : reachable === false ? (
        <Banner className="mt-item" tone="offline" label="Offline" title="No connection to the TRI server" detail="Saved copies are shown and marked. Nothing can be approved or sent until the connection returns." />
      ) : null}

      {/* The briefing: what APEX says matters, in the server's own words. */}
      <View className="mt-group">
        <Loadable resource={briefing} rows={3}>
          {({ briefing: b }) => {
            const orb: OrbState = mood !== "idle" ? mood : b.governanceAndIntegrity.pendingApprovals > 0 ? "awaiting_approval" : "idle";
            return (
            <View>
              <View className={wide ? "flex-row items-center gap-group" : undefined}>
              <Animated.View entering={enter(0)}><View className="items-center">
                <Pressable accessibilityRole="button" accessibilityLabel={tr("Talk to APEX")} onPress={() => router.navigate({ pathname: "/apex", params: { talk: "1" } })} className="active:opacity-70">
                  <Orb state={orb} size={216} />
                </Pressable>
                <View className="mt-stack flex-row items-center gap-item">
                  <Pill text={`APEX · ${tr(ORB_LABEL[orb])}`} tone={orb === "offline" ? "bad" : "accent"} />
                  <Clock />
                </View>
              </View></Animated.View>
              <Animated.View entering={enter(1)} style={wide ? { flex: 1 } : undefined}><View className={wide ? undefined : "mt-group"}>
                <T variant="caption" className="font-semi uppercase tracking-[1.6px] text-primary">APEX briefing</T>
                <T variant="quote" className="mt-stack">{b.executiveSummary}</T>
                <Evidence basis="Confirmed" source={b.narrativeSource ? humanize(b.narrativeSource) : "APEX"} workspace={workspaceName} at={dateTime(b.generatedAt)} />
              </View></Animated.View>
              </View>
              <Animated.View entering={enter(2)}><View className="mt-inset flex-row gap-stack">
                <Readout label="Decisions" value={String(b.governanceAndIntegrity.pendingApprovals)} lit={b.governanceAndIntegrity.pendingApprovals > 0} onPress={() => router.push("/approvals")} />
                <Readout label="Alerts" value={String(b.alerts?.length ?? 0)} />
                <Readout label="Priorities" value={String(Math.min(3, b.priorities?.length ?? 0))} />
              </View></Animated.View>
              <ActionButton label="Talk to APEX" icon="mic" className="mt-inset" onPress={() => router.navigate({ pathname: "/apex", params: { talk: "1" } })} />

              <View className="mt-group"><NextStep /></View>

              <Section title="Your part" note="APEX watches and proposes. You decide. These four screens are all you need day to day.">
                <Group>
                  <Row title="Decide what is waiting" detail="Approve or reject. Nothing happens until you do." icon="checkmark.circle" value={waiting === null ? undefined : String(waiting)} onPress={() => router.push("/approvals")} />
                  <Row title="See what we sell" detail="Every product and offer, its price and where it is sold." icon="bag" onPress={() => router.push("/selling")} />
                  <Row title="See what APEX has learned" detail="Lessons from real outcomes, and the changes they suggest." icon="brain.head.profile" onPress={() => router.push("/learning")} />
                  <Row title="How TRI works" detail="What APEX does on its own and what waits for you." icon="checklist" last onPress={() => router.push("/how")} />
                </Group>
              </Section>

              <Section title="APEX proposes" note="Taken from its briefing, the next milestone and what it has learned. Nothing is carried out from here.">
                <ProposalsPanel />
              </Section>

              <View className="mt-group"><WatchPanel /></View>
              <View className="mt-inset"><GoalPanel /></View>

              <Section title="What moved" note="APEX compares today's readings with the last earlier day's.">
                <MovedPanel />
              </Section>

              {/* Critical and warning alerts are already in the watch panel above; only the informational ones are listed here. */}
              {notes(b.alerts).length > 0 ? (
                <Section title="Also noted by APEX">
                  <Group>
                    {notes(b.alerts).map((a, index, all) => (
                      <Row key={`${a.kind}-${index}`} title={a.message} status={a.severity} tone="neutral" last={index === all.length - 1} />
                    ))}
                  </Group>
                </Section>
              ) : null}

              <Section title="Verified results" note="From the server's verified ledger. Estimates are labelled." action={{ label: "Finance", onPress: () => router.push("/finance") }}>
                <View className="flex-row gap-inset">
                  <Fact label="Collected" value={money(b.verifiedFinancials.collectedRevenueCents)} source="Verified" />
                  <Fact label="Net profit" value={money(b.verifiedFinancials.netProfitCents)} source="Verified" />
                </View>
                <View className="mt-inset flex-row gap-inset">
                  <Fact label="AI spend" value={money(b.verifiedFinancials.estimatedAiSpendCents)} source="Estimated" />
                  <Fact label="Qualified leads" value={String(b.commercialPipeline.qualifiedLeadsCount)} source="Observed" />
                </View>
              </Section>

            </View>
            );
          }}
        </Loadable>
        {briefing.data === null && briefing.error ? <View className="mt-group gap-inset"><WatchPanel /><GoalPanel /></View> : null}
      </View>

      <Section title="Waiting for your decision" action={{ label: "All approvals", onPress: () => router.push("/approvals") }}>
        <Loadable resource={approvals} rows={2}>
          {({ approvals: list }) =>
            list.length === 0 ? (
              <EmptyLine text="Nothing is waiting for your approval." />
            ) : (
              <Group>
                {list.slice(0, 3).map((a, index, all) => (
                  <Row key={a.id} title={a.summary} detail={tr("{action} · up to {amount} · expires {when}", { action: humanize(a.actionType), amount: money(a.estimatedCostCents), when: dateTime(a.expiresAt) })} last={index === all.length - 1} onPress={() => router.push("/approvals")} />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>

      <View className="mt-group">
        <ActionButton label={more ? "Hide the details" : "Show the details"} kind="quiet" accessibilityState={{ expanded: more }} onPress={() => setMore((v) => !v)} />
        {more ? null : <T variant="caption" className="mt-stack text-center">What TRI is running, system health, the audit log and reminders.</T>}
      </View>
      {more ? (
        <View>
      <Section title="What TRI is running" action={{ label: "Missions", onPress: () => router.push("/missions") }}>
        <Loadable resource={heartbeats} rows={1}>
          {({ heartbeats: list }) =>
            list.length === 0 ? (
              <EmptyLine text="No worker has reported in during the last five minutes, so nothing is shown as running." />
            ) : (
              <Group><Row title={list.length === 1 ? tr("1 worker reporting") : tr("{n} workers reporting", { n: list.length })} detail="NEXUS heartbeats in the last five minutes" last onPress={() => router.push("/missions")} /></Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="System health" action={{ label: "Details", onPress: () => router.push("/health") }}>
        <Loadable resource={integrations} rows={1}>
          {({ integrations: list, summary }) => {
            const configured = summary?.configuredCount ?? list.filter((i) => i.configured).length;
            return (
              <Group>
                <Row
                  title={tr("{a} of {b} providers configured", { a: configured, b: list.length })}
                  detail={configured === 0 ? "No provider has credentials on this server; paid and external actions stay blocked." : "Configured does not mean verified. Open details for each provider."}
                  status={configured === list.length ? "configured" : "requires authorization"}
                  last
                  onPress={() => router.push("/health")}
                />
              </Group>
            );
          }}
        </Loadable>
      </Section>

      <Section title="Recently recorded" note="From the server's audit log">
        <Loadable resource={audit} rows={2}>
          {({ logs }) =>
            logs.length === 0 ? (
              <EmptyLine text="The audit log has no entries for this workspace yet." />
            ) : (
              <Group>
                {logs.slice(0, 4).map((log, index, all) => (
                  <Row key={log.id} title={humanize(log.action)} detail={`${log.actorId} · ${dateTime(log.createdAt)}`} status={log.outcome} last={index === all.length - 1} />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Commitments and reminders" note="Manual TRI events from the server (GET /v1/calendar/events).">
        <Loadable resource={calendar} rows={2}>
          {({ events, sync }) => (
            <>
              <Records records={events} empty="No commitment is recorded yet." />
              <T variant="caption" className="mt-stack">{sync.note}</T>
            </>
          )}
        </Loadable>
      </Section>

        </View>
      ) : null}

      <Section title="Quick actions">
        <Group>
          <Row title="Personal HQ" icon="person.circle" onPress={() => router.push("/personal")} />
          <Row title="Inbox" icon="tray" onPress={() => router.push("/inbox")} />
          <Row title="Pause paid operations" icon="power" onPress={() => router.push("/emergency")} />
          <Row title="What TRI remembers" icon="brain.head.profile" last onPress={() => router.push("/memory")} />
        </Group>
      </Section>
      <View className="mt-group"><Pill text={tr("Workspace: {name}", { name: workspaceName })} /></View>
    </Screen>
  );
}

export default function TodayScreen() {
  const { language } = useTri();
  return (
    <WorkspaceGateScreen fallbackTitle={greeting(new Date(), language)}>
      {(workspaceId, workspaceName) => <Today workspaceId={workspaceId} workspaceName={workspaceName} />}
    </WorkspaceGateScreen>
  );
}

function WorkspaceGateScreen({ children, fallbackTitle }: { children: (id: string, name: string) => React.ReactElement; fallbackTitle: string }) {
  const { workspace } = useTri();
  if (workspace) return children(workspace.workspace.id, workspace.workspace.name);
  return (
    <Screen tab title={fallbackTitle}>
      <WorkspaceGate>{() => null}</WorkspaceGate>
    </Screen>
  );
}
