import { router } from "expo-router";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import type { Planned } from "@/lib/os/notifications";

import { lastRecordedControl } from "./approvals";
import { linkHold } from "./deepLinks";
import { tr } from "./i18n";
import { type GoalPath, goalPath } from "./goal";
import { heldCounts } from "./outbox";
import { alertSettingsLoaded, phoneAlerts, useAlertSettings } from "./phoneAlerts";
import { type Proposal, proposals as proposalsFrom } from "./proposals";
import { freshSignals, type Signal, watch, watchMood } from "./proactive";
import { alertDecision, expiryReminders, interruptDecision } from "./quietHours";
import type * as S from "./schemas";
import { type Change, dayOf, type Snapshot, whatMoved } from "./snapshot";
import { speak, stopSpeaking } from "./tts";
import { openingLine, spokenLine } from "./voice";
import { useTri } from "./TriProvider";
import { useOutbox } from "./useOutbox";
import { useSnapshots } from "./useSnapshots";
import { type Resource, useResource } from "./useResource";
import type { z } from "zod";

/** How often APEX looks again while the app is open. */
export const WATCH_EVERY_MS = 90_000;
/** Readings that move slowly (milestones, readiness, release gate, marketplaces, print packages) are re-read less often. */
export const SLOW_EVERY_MS = 10 * 60_000;

interface WatchValue {
  briefing: Resource<z.infer<typeof S.BriefingResponse>>;
  approvals: Resource<z.infer<typeof S.ApprovalList>>;
  integrations: Resource<z.infer<typeof S.IntegrationsHealth>>;
  audit: Resource<z.infer<typeof S.AuditLogs>>;
  heartbeats: Resource<z.infer<typeof S.Heartbeats>>;
  wealth: Resource<z.infer<typeof S.WealthCenter>>;
  readiness: Resource<z.infer<typeof S.WealthReadiness>>;
  gate: Resource<z.infer<typeof S.ReleaseGate>>;
  /** The path to the owner's goal, from the server's milestones, readiness and release gate only. */
  goal: GoalPath;
  /** What differs from the last earlier day this phone has readings for; `since` is null when there is none yet. */
  moved: { since: string | null; changes: Change[] };
  /** What TRIAPP learned from verified outcomes. */
  lessons: Resource<z.infer<typeof S.LearningRecords>>;
  /** What APEX puts forward, from the server's own words only. */
  proposals: Proposal[];
  /** Something new that needs the owner and has taken over the screen; null when nothing has. */
  calling: Signal | null;
  dismissCall: () => void;
  /** Shows the take-over screen with a harmless test message, so the owner can see and hear how it works. */
  testCall: () => void;
  signals: Signal[];
  mood: ReturnType<typeof watchMood>;
  /** When the server last answered one of the checks; null until it has. */
  checkedAt: number | null;
  /** Nothing has been read yet, so "all quiet" cannot be said. */
  pending: boolean;
  checkNow: () => void;
  refreshing: boolean;
}

const WatchContext = createContext<WatchValue | null>(null);

/** Open a screen from an alert: at once when unlocked, otherwise after the owner unlocks. */
export function openWhenUnlocked(route: unknown): void {
  const target = linkHold.arrive(typeof route === "string" ? route : null);
  if (target !== "/") router.navigate(target as never);
}

/**
 * APEX's standing watch. It reads the same things the home screen shows, looks again on its own, and works out
 * what needs the owner. It reads only; it never approves, sends or changes anything.
 */
export function WatchProvider({ children }: { children: ReactNode }) {
  const { api, language, workspace, reachable, status, scope } = useTri();
  const id = workspace?.workspace.id ?? null;
  const briefing = useResource(id ? `briefing:${id}:${language}` : null, (signal) => api.briefing(id!, language, { signal }));
  const approvals = useResource(id ? `approvals:${id}:pending` : null, (signal) => api.approvals(id!, "pending", { signal }));
  const integrations = useResource(id ? "integrations" : null, (signal) => api.integrations({ signal }));
  const audit = useResource(id ? `audit:${id}` : null, (signal) => api.auditLogs(id!, { signal }));
  const heartbeats = useResource(id ? `heartbeats:${id}` : null, (signal) => api.heartbeats(id!, { signal }));
  const trading = useResource(id ? `quantRisk:${id}` : null, (signal) => api.quantRiskPolicy(id!, { signal }));
  const journeys = useResource(id ? `journeys:${id}` : null, (signal) => api.integrityJourneys(id!, { signal }));
  const wealth = useResource(id ? `wealthCenter:${id}` : null, (signal) => api.wealthCenter(id!, { signal }));
  const readiness = useResource(id ? `wealthReadiness:${id}` : null, (signal) => api.wealthReadiness(id!, { signal }));
  const gate = useResource(id ? `releaseGate:${id}` : null, (signal) => api.releaseGate(id!, { signal }));
  const channels = useResource(id ? `marketplaces:${id}` : null, (signal) => api.marketplaces(id!, { signal }));
  const packages = useResource(id ? `kdpPackages:${id}` : null, (signal) => api.kdpPackages(id!, { signal }));
  const lessons = useResource(id ? `learning:${id}` : null, (signal) => api.learningRecords(id!, { signal }));
  const snapshots = useSnapshots(scope, id);
  const outbox = useOutbox();
  const settings = useAlertSettings();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const all = [briefing, approvals, integrations, audit, heartbeats, trading, journeys];
  const slow = [wealth, readiness, gate, channels, packages, lessons];
  const allRef = useRef(all);
  allRef.current = all;
  const slowRef = useRef(slow);
  slowRef.current = slow;
  const slowAt = useRef(Date.now());
  const checkNow = useCallback(() => {
    setNowMs(Date.now()); slowAt.current = Date.now();
    allRef.current.forEach((r) => r.refresh()); slowRef.current.forEach((r) => r.reload());
  }, []);

  // Look again on a timer and whenever the owner comes back to the app.
  useEffect(() => {
    if (status !== "active" || !id) return;
    const again = () => {
      setNowMs(Date.now()); allRef.current.forEach((r) => r.reload());
      if (Date.now() - slowAt.current >= SLOW_EVERY_MS) { slowAt.current = Date.now(); slowRef.current.forEach((r) => r.reload()); }
    };
    const timer = setInterval(() => { if (AppState.currentState === "active") again(); }, WATCH_EVERY_MS);
    const sub = AppState.addEventListener("change", (next) => { if (next === "active") again(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [status, id]);

  // Today's readings, kept on this phone. Only a reading the server answered just now is recorded: a saved copy is not.
  const live = <T,>(r: Resource<T>): T | null => (r.error || r.stale ? null : r.data);
  const fresh = useMemo<Snapshot | null>(() => {
    if (!id) return null;
    const b = live(briefing)?.briefing ?? null;
    const w = live(wealth)?.report ?? null;
    const a = live(approvals)?.approvals ?? null;
    const m = live(channels)?.marketplaces ?? null;
    const p = live(packages)?.packages ?? null;
    const j = live(journeys)?.journeys ?? null;
    return {
      day: dayOf(nowMs), takenAt: nowMs,
      collectedCents: w?.verifiedFinancials.collectedRevenueCents ?? b?.verifiedFinancials.collectedRevenueCents ?? null,
      netProfitCents: w?.verifiedFinancials.netProfitCents ?? b?.verifiedFinancials.netProfitCents ?? null,
      pendingApprovals: a ? a.filter((x) => x.status === "pending").length : null,
      milestones: w ? Object.fromEntries(w.milestones.map((x) => [x.id, { label: x.label, achieved: x.achieved }])) : null,
      readiness: live(readiness)?.readiness.dimensions ?? null,
      releaseApproved: live(gate)?.gate.approvedForProduction ?? null,
      marketplaces: m ? Object.fromEntries(m.map((x) => [x.definition.id, { name: x.definition.displayName, connected: x.apiConnected }])) : null,
      failingPackages: p ? p.filter((x) => !x.preflight.passed).map((x) => x.projectId) : null,
      failedJourneys: j ? j.filter((x) => x.status === "failed").length : null,
      liveTrading: live(trading)?.liveEnabled ?? null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, nowMs, briefing.data, wealth.data, approvals.data, channels.data, packages.data, journeys.data, readiness.data, gate.data, trading.data, briefing.stale, wealth.stale, approvals.stale]);
  const record = snapshots.record;
  useEffect(() => { if (fresh && status === "active" && snapshots.loaded) record(fresh); }, [fresh, status, snapshots.loaded, record]);
  const moved = useMemo(
    () => ({ since: snapshots.store.previous?.day ?? null, changes: whatMoved(snapshots.store.previous, snapshots.store.today) }),
    [snapshots.store],
  );
  const goal = useMemo(
    () => goalPath({ milestones: wealth.data?.report.milestones ?? null, readiness: readiness.data?.readiness.dimensions ?? null, gate: gate.data?.gate ?? null }),
    [wealth.data, readiness.data, gate.data],
  );
  const failingPackages = useMemo(
    () => packages.data?.packages.filter((x) => !x.preflight.passed).map((x) => ({ id: x.projectId, title: x.metadata.title })) ?? null,
    [packages.data],
  );

  const counts = heldCounts(outbox.messages, id ?? undefined);
  const signals = useMemo(
    () => watch({
      nowMs, reachable,
      approvals: approvals.data?.approvals ?? null,
      alerts: briefing.data?.briefing.alerts ?? null,
      control: lastRecordedControl(audit.data?.logs),
      held: counts.held, uncertain: counts.uncertain,
      trading: trading.data, journeys: journeys.data?.journeys ?? null,
      failingPackages, moved: moved.since ? { since: moved.since, changes: moved.changes } : null,
    }),
    [nowMs, reachable, approvals.data, briefing.data, audit.data, counts.held, counts.uncertain, trading.data, journeys.data, failingPackages, moved],
  );

  // Alerts: the first complete check is the baseline; after it, only something new may light the phone up.
  const seen = useRef<{ key: string; ids: Set<string> } | null>(null);
  const [planned, setPlanned] = useState<Planned<"urgent" | "attention">[]>([]);
  const [calling, setCalling] = useState<Signal | null>(null);
  const dismissCall = useCallback(() => { stopSpeaking(); setCalling(null); }, []);
  const testCall = useCallback(() => {
    const test: Signal = { id: "test", level: "high", title: "This is a test. Nothing needs you.", detail: "This is how APEX will get your attention while TRI is open.", route: "/notifications", source: "This phone" };
    setCalling(test);
    speak(spokenLine(test, 0), language, { onDone: () => {}, onError: () => {} });
  }, [language]);
  // Nothing stays on screen across a lock or a sign-out.
  useEffect(() => { if (status !== "active") { stopSpeaking(); setCalling(null); } }, [status]);
  const ready = status === "active" && !!id && approvals.data !== null && audit.data !== null;
  useEffect(() => {
    const key = `${scope}:${id}`;
    if (!ready) { if (seen.current?.key !== key) seen.current = null; return; }
    const fresh = freshSignals(signals, seen.current?.key === key ? seen.current.ids : null);
    if (seen.current?.key !== key) seen.current = { key, ids: new Set() };
    for (const s of signals) seen.current.ids.add(s.id);
    const hour = new Date().getHours();
    // While the app is open: say it aloud and take over the screen, for the most urgent new thing only.
    const loud = fresh.filter((s) => { const d = interruptDecision(s.level, hour, settings); return d.speak || d.call; });
    if (loud.length > 0 && alertSettingsLoaded()) {
      const first = loud[0]!;
      const how = interruptDecision(first.level, hour, settings);
      if (how.call) setCalling(first);
      if (how.speak) speak(spokenLine(first, loud.length - 1), language, { onDone: () => {}, onError: () => {} });
    }
    const due = fresh.filter((s) => alertDecision(s.level, hour, settings) === "notify");
    if (due.length === 0) return;
    setPlanned(due.map((s) => ({
      id: s.id, kind: s.level === "critical" ? "urgent" as const : "attention" as const,
      title: tr("TRI needs you"),
      body: tr(s.level === "critical" ? "Something urgent needs your attention. Open TRI to see it." : "Something is waiting for your decision. Open TRI to see it."),
      at: new Date(Date.now() + 3000), data: { route: s.route },
    })));
  }, [signals, ready, settings, scope, id, language]);
  phoneAlerts.useSchedule(planned, { scope: "watch" });
  // Reminders the phone rings by itself, even when TRI is closed: half an hour before a waiting decision runs out.
  const pending = approvals.data?.approvals ?? null;
  const reminders = useMemo<Planned<"urgent" | "attention">[]>(
    () => (status === "active" ? expiryReminders(pending, Date.now(), settings) : []).map((r) => ({
      id: r.id, kind: "attention" as const, title: tr("TRI needs you"),
      body: tr("A decision is about to run out. Open TRI to see it."), at: new Date(r.atMs), data: { route: "/approvals" },
    })),
    [pending, settings, status],
  );
  phoneAlerts.useSchedule(reminders, { scope: "expiry" });
  phoneAlerts.useAction("urgent", (event) => openWhenUnlocked(event.data.route));
  phoneAlerts.useAction("attention", (event) => openWhenUnlocked(event.data.route));

  const proposals = useMemo(
    () => proposalsFrom({ priorities: briefing.data?.briefing.priorities ?? null, next: goal.next, blocker: goal.blocker, lessons: lessons.data?.records ?? null }),
    [briefing.data, goal, lessons.data],
  );

  // When TRI opens, APEX says once what needs the owner and what it proposes, then (if chosen) reads its briefing.
  const spoken = useRef<string | null>(null);
  const summary = briefing.data?.briefing.executiveSummary;
  const speakable = ready && briefing.data !== null;
  useEffect(() => {
    if (!speakable || !id || spoken.current === id || !alertSettingsLoaded()) return;
    spoken.current = id;
    if (settings.speakUp) speak(openingLine(signals, proposals[0] ?? null), language, { onDone: () => {}, onError: () => {} });
    if (settings.speakBriefing && summary) speak(summary, language, { onDone: () => {}, onError: () => {} });
    // Said once per opening: later changes are raised by the watch, not by saying this again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speakable, id, settings, language]);

  const value = useMemo<WatchValue>(() => {
    const times = [briefing, approvals, integrations, audit, heartbeats].filter((r) => !r.error && r.savedAt).map((r) => r.savedAt as number);
    return {
      briefing, approvals, integrations, audit, heartbeats, wealth, readiness, gate, goal, moved, lessons, proposals, calling, dismissCall, testCall, signals, mood: watchMood(signals, reachable),
      checkedAt: times.length ? Math.max(...times) : null,
      pending: approvals.data === null && briefing.data === null && !approvals.error && !briefing.error,
      checkNow, refreshing: briefing.refreshing || approvals.refreshing,
    };
  }, [briefing, approvals, integrations, audit, heartbeats, wealth, readiness, gate, goal, moved, lessons, proposals, calling, dismissCall, testCall, signals, reachable, checkNow]);

  return <WatchContext.Provider value={value}>{children}</WatchContext.Provider>;
}

export function useWatch(): WatchValue {
  const value = useContext(WatchContext);
  if (!value) throw new Error("useWatch must be used inside WatchProvider");
  return value;
}
