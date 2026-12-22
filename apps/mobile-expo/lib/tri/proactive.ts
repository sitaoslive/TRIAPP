import type { Params } from "./i18n";
import type { Change } from "./snapshot";

/**
 * What APEX notices on its own while the app is open. Every signal is worked out from something the server
 * actually reported (or from this phone's own state) and names that source. It only ever points the owner at a
 * screen: nothing here approves, sends or changes anything.
 */
export type SignalLevel = "critical" | "high" | "normal";

export interface Signal {
  /** Stable across checks, so the same thing is never raised twice. */
  id: string;
  level: SignalLevel;
  title: string;
  params?: Params;
  /** The title is the server's own words and must not be translated. */
  raw?: boolean;
  detail?: string;
  detailParams?: Params;
  route: string;
  source: string;
}

export interface Readings {
  nowMs: number;
  reachable: boolean | null;
  approvals: { id: string; summary: string; status: string; expiresAt?: string | null }[] | null;
  alerts: { severity: string; kind: string; message: string }[] | null;
  control: { halted: boolean; at: string } | null;
  held: number;
  uncertain: number;
  /** From the trading risk policy: whether real-money trading is on, and the halts in force. */
  trading?: { liveEnabled: boolean; halts: { scope: string; scopeId: string; reason: string; setAt: string }[] } | null;
  /** From the release journeys: the server's own checks of its end-to-end paths. */
  journeys?: { journeyId: string; title: string; status: string }[] | null;
  /** Print packages whose own preflight did not pass. */
  failingPackages?: { id: string; title: string }[] | null;
  /** What differs from the last earlier day's readings, and which day that was. */
  moved?: { since: string; changes: Change[] } | null;
}

const SOON_MS = 2 * 60 * 60 * 1000;
const ORDER: Record<SignalLevel, number> = { critical: 0, high: 1, normal: 2 };
const ALERT_ROUTE: Record<string, string> = {
  governance: "/approvals", approvals: "/approvals", revenue: "/revenue", commercial: "/revenue", finance: "/finance",
  integrity: "/health", mission: "/missions", missions: "/missions", security: "/security",
};

export function watch(r: Readings): Signal[] {
  const out: Signal[] = [];
  if (r.reachable === false) {
    out.push({ id: "link:down", level: "critical", title: "No connection to the TRI server", detail: "What you see is a saved copy. Nothing can be approved or sent.", route: "/health", source: "This phone" });
  }
  if (r.control?.halted) {
    out.push({ id: `halt:${r.control.at}`, level: "critical", title: "This workspace is paused", detail: "Last recorded in the audit log. TRI starts no new work here until you resume it.", route: "/emergency", source: "Audit log" });
  }
  if (r.trading?.liveEnabled) {
    out.push({ id: "trading:live", level: "critical", title: "Live trading is switched on", detail: "The server reports that real money can be traded. TRI is meant to trade on paper only.", route: "/quant-desk", source: "Trading risk policy" });
  }
  const failed = (r.journeys ?? []).filter((j) => j.status === "failed");
  if (failed.length > 0) {
    out.push({
      id: `journeys:failed:${failed.map((j) => j.journeyId).sort().join(",")}`, level: "high",
      title: failed.length === 1 ? "1 release check failed" : "{n} release checks failed", params: { n: failed.length },
      detail: failed[0]!.title, route: "/release", source: "Release journeys",
    });
  }
  // Changes since the last earlier day: raised once each, because the id carries the change and the day compared with.
  for (const c of r.moved?.changes ?? []) {
    const level: SignalLevel | null =
      c.kind === "marketplace_disconnected" || c.kind === "milestone_reached" ? "high"
      : c.kind === "readiness" ? (c.tone === "bad" ? "high" : "normal") : null;
    if (level) out.push({ id: `moved:${r.moved!.since}:${c.id}`, level, title: c.title, params: c.params, route: c.route, source: c.source });
  }
  const failing = r.failingPackages ?? [];
  if (failing.length > 0) {
    out.push({
      id: `packages:failing:${failing.map((p) => p.id).sort().join(",")}`, level: "normal",
      title: failing.length === 1 ? "1 print package fails its checks" : "{n} print packages fail their checks", params: { n: failing.length },
      detail: failing[0]!.title, route: "/products", source: "Print packages",
    });
  }
  const halts = r.trading?.halts ?? [];
  if (halts.length > 0) {
    out.push({
      id: `trading:halts:${halts.map((h) => `${h.scope}:${h.scopeId}:${h.setAt}`).sort().join(",")}`, level: "normal",
      title: halts.length === 1 ? "1 trading halt is in force" : "{n} trading halts are in force", params: { n: halts.length },
      detail: halts[0]!.reason, route: "/quant-desk", source: "Trading risk policy",
    });
  }
  for (const [index, a] of (r.alerts ?? []).entries()) {
    const critical = a.severity === "critical";
    if (!critical && a.severity !== "warning") continue;
    out.push({ id: `alert:${a.kind}:${index}:${a.message}`, level: critical ? "critical" : "normal", title: a.message, raw: true, route: ALERT_ROUTE[a.kind] ?? "/health", source: "APEX briefing" });
  }
  const open = (r.approvals ?? []).filter((a) => a.status === "pending");
  const soon = open
    .map((a) => ({ a, left: a.expiresAt ? Date.parse(a.expiresAt) - r.nowMs : Number.NaN }))
    .filter((x) => Number.isFinite(x.left) && x.left > 0 && x.left <= SOON_MS)
    .sort((x, y) => x.left - y.left);
  for (const { a, left } of soon) {
    out.push({
      id: `expiring:${a.id}`, level: "high", title: "A decision expires in {n} min", params: { n: Math.max(1, Math.round(left / 60000)) },
      detail: a.summary, route: "/approvals", source: "Approvals",
    });
  }
  const rest = open.length - soon.length;
  if (rest > 0) {
    out.push({
      id: `waiting:${open.filter((a) => !soon.some((s) => s.a.id === a.id)).map((a) => a.id).sort().join(",")}`, level: "high",
      title: rest === 1 ? "1 decision is waiting for you" : "{n} decisions are waiting for you", params: { n: rest },
      detail: "Nothing they cover happens until you decide.", route: "/approvals", source: "Approvals",
    });
  }
  if (r.uncertain > 0) {
    out.push({
      id: `outbox:uncertain:${r.uncertain}`, level: "high",
      title: r.uncertain === 1 ? "1 message may not have reached APEX" : "{n} messages may not have reached APEX", params: { n: r.uncertain },
      detail: "The answer was lost. Check before sending it again.", route: "/apex", source: "This phone",
    });
  }
  if (r.held > 0) {
    out.push({
      id: `outbox:held:${r.held}`, level: "normal",
      title: r.held === 1 ? "1 message is held on this phone" : "{n} messages are held on this phone", params: { n: r.held },
      detail: "Written without a connection. They are sent only when you send them.", route: "/apex", source: "This phone",
    });
  }
  return out.map((s, i) => ({ s, i })).sort((x, y) => ORDER[x.s.level] - ORDER[y.s.level] || x.i - y.i).map((x) => x.s);
}

/** Signals that were not there at the last check. The first check sets the baseline and raises nothing. */
export function freshSignals(signals: Signal[], seen: ReadonlySet<string> | null): Signal[] {
  if (seen === null) return [];
  return signals.filter((s) => !seen.has(s.id));
}

/** The state the APEX core shows for what was found. */
export function watchMood(signals: Signal[], reachable: boolean | null): "offline" | "error" | "awaiting_approval" | "idle" {
  if (reachable === false) return "offline";
  if (signals.some((s) => s.level === "critical")) return "error";
  if (signals.some((s) => s.level === "high")) return "awaiting_approval";
  return "idle";
}
