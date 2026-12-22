import type { Params } from "./i18n";

/**
 * One day's readings, kept on this phone so APEX can say what moved since the last day the app was open. Every
 * field is what the server reported; a reading that did not arrive is null and is never compared.
 */
export interface Snapshot {
  day: string; takenAt: number;
  collectedCents: number | null; netProfitCents: number | null; pendingApprovals: number | null;
  milestones: Record<string, { label: string; achieved: boolean }> | null;
  readiness: Record<string, string> | null;
  releaseApproved: boolean | null;
  marketplaces: Record<string, { name: string; connected: boolean }> | null;
  failingPackages: string[] | null;
  failedJourneys: number | null;
  liveTrading: boolean | null;
}
export interface SnapshotStore { today: Snapshot | null; previous: Snapshot | null }
export const EMPTY_STORE: SnapshotStore = { today: null, previous: null };

export const snapshotKey = (scope: string, workspaceId: string) => `tri.apex:${scope}:~moved:${workspaceId}`;

/** The calendar day on this phone, as YYYY-MM-DD. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const FIELDS = ["collectedCents", "netProfitCents", "pendingApprovals", "milestones", "readiness", "releaseApproved", "marketplaces", "failingPackages", "failedJourneys", "liveTrading"] as const;

function isSnapshot(value: unknown): value is Snapshot {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.day) && typeof v.takenAt === "number" && FIELDS.every((f) => f in v);
}

/** A damaged or unknown saved copy starts empty rather than being half-trusted. */
export function parseSnapshots(raw: string | null): SnapshotStore {
  if (!raw) return EMPTY_STORE;
  try {
    const v = JSON.parse(raw) as { today?: unknown; previous?: unknown };
    return { today: isSnapshot(v.today) ? v.today : null, previous: isSnapshot(v.previous) ? v.previous : null };
  } catch { return EMPTY_STORE; }
}

/**
 * Fold a fresh set of readings in. On the same day it replaces today's copy, keeping an earlier reading where the
 * fresh one did not arrive. On a new day, what was "today" becomes the day to compare against. A clock that went
 * backwards changes nothing.
 */
export function rollSnapshots(store: SnapshotStore, fresh: Snapshot): SnapshotStore {
  if (!store.today) return { today: fresh, previous: store.previous };
  if (fresh.day < store.today.day) return store;
  if (fresh.day === store.today.day) {
    const merged = { ...fresh } as Record<string, unknown>;
    for (const f of FIELDS) if (fresh[f] === null) merged[f] = store.today[f];
    return { today: merged as unknown as Snapshot, previous: store.previous };
  }
  return { today: fresh, previous: store.today };
}

export type ChangeKind =
  | "revenue" | "profit" | "decisions" | "milestone_reached" | "milestone_lost" | "readiness" | "release" | "marketplace_connected"
  | "marketplace_disconnected" | "packages_failing" | "packages_fixed" | "journeys" | "live_trading";
export interface Change {
  id: string; kind: ChangeKind; tone: "good" | "bad" | "neutral";
  title: string; params?: Params; route: string; source: string;
}

const READINESS_RANK: Record<string, number> = { BLOCKED: 0, UNVERIFIED: 1, SIMULATED: 2, PARTIALLY_VERIFIED: 3, VERIFIED: 4 };
const words = (state: string) => state.replace(/_/g, " ").toLowerCase();
const area = (dimension: string) => dimension.replace(/Readiness$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

/** What differs between two days' readings. Money amounts are passed in cents for the screen to format. */
export function whatMoved(before: Snapshot | null, now: Snapshot | null): Change[] {
  if (!before || !now) return [];
  const out: Change[] = [];
  const both = <T>(a: T | null, b: T | null): [T, T] | null => (a !== null && b !== null ? [a, b] : null);

  const live = both(before.liveTrading, now.liveTrading);
  if (live && live[0] !== live[1]) out.push({ id: `live:${live[1]}`, kind: "live_trading", tone: live[1] ? "bad" : "good", title: live[1] ? "Live trading was switched on" : "Live trading was switched off", route: "/quant-desk", source: "Trading risk policy" });

  const ms = both(before.milestones, now.milestones);
  if (ms) for (const [id, m] of Object.entries(ms[1])) {
    const was = ms[0][id];
    if (!was || was.achieved === m.achieved) continue;
    out.push(m.achieved
      ? { id: `milestone:${id}:reached`, kind: "milestone_reached", tone: "good", title: "Milestone reached: {label}", params: { label: m.label }, route: "/wealth", source: "Wealth centre" }
      : { id: `milestone:${id}:lost`, kind: "milestone_lost", tone: "bad", title: "No longer reached: {label}", params: { label: m.label }, route: "/wealth", source: "Wealth centre" });
  }

  const money = (kind: "revenue" | "profit", a: number | null, b: number | null, up: string, down: string) => {
    const pair = both(a, b);
    if (!pair || pair[0] === pair[1]) return;
    const rose = pair[1] > pair[0];
    out.push({ id: `${kind}:${pair[0]}:${pair[1]}`, kind, tone: rose ? "good" : "bad", title: rose ? up : down, params: { cents: Math.abs(pair[1] - pair[0]), fromCents: pair[0], toCents: pair[1] }, route: "/finance", source: "Verified ledger" });
  };
  money("revenue", before.collectedCents, now.collectedCents, "Verified revenue rose by {amount}", "Verified revenue fell by {amount}");
  money("profit", before.netProfitCents, now.netProfitCents, "Verified net profit rose by {amount}", "Verified net profit fell by {amount}");

  const rel = both(before.releaseApproved, now.releaseApproved);
  if (rel && rel[0] !== rel[1]) out.push({ id: `release:${rel[1]}`, kind: "release", tone: rel[1] ? "good" : "bad", title: rel[1] ? "The server cleared itself for real work" : "The server is no longer cleared for real work", route: "/release", source: "Release gate" });

  const rd = both(before.readiness, now.readiness);
  if (rd) for (const [dim, state] of Object.entries(rd[1])) {
    const was = rd[0][dim];
    if (was === undefined || was === state) continue;
    const better = (READINESS_RANK[state] ?? 1) > (READINESS_RANK[was] ?? 1);
    const worse = (READINESS_RANK[state] ?? 1) < (READINESS_RANK[was] ?? 1);
    out.push({ id: `readiness:${dim}:${was}:${state}`, kind: "readiness", tone: better ? "good" : worse ? "bad" : "neutral", title: "Readiness of {area}: {from} → {to}", params: { area: area(dim), from: words(was), to: words(state) }, route: "/wealth", source: "Commercial readiness" });
  }

  const mk = both(before.marketplaces, now.marketplaces);
  if (mk) for (const [id, m] of Object.entries(mk[1])) {
    const was = mk[0][id];
    if (!was || was.connected === m.connected) continue;
    out.push(m.connected
      ? { id: `marketplace:${id}:on`, kind: "marketplace_connected", tone: "good", title: "{name} is now connected", params: { name: m.name }, route: "/catalogue", source: "Marketplaces" }
      : { id: `marketplace:${id}:off`, kind: "marketplace_disconnected", tone: "bad", title: "{name} is no longer connected", params: { name: m.name }, route: "/catalogue", source: "Marketplaces" });
  }

  const pk = both(before.failingPackages, now.failingPackages);
  if (pk) {
    const newly = pk[1].filter((id) => !pk[0].includes(id));
    const fixed = pk[0].filter((id) => !pk[1].includes(id));
    if (newly.length) out.push({ id: `packages:failing:${[...newly].sort().join(",")}`, kind: "packages_failing", tone: "bad", title: newly.length === 1 ? "1 more print package fails its checks" : "{n} more print packages fail their checks", params: { n: newly.length }, route: "/products", source: "Print packages" });
    if (fixed.length) out.push({ id: `packages:fixed:${[...fixed].sort().join(",")}`, kind: "packages_fixed", tone: "good", title: fixed.length === 1 ? "1 print package no longer fails its checks" : "{n} print packages no longer fail their checks", params: { n: fixed.length }, route: "/products", source: "Print packages" });
  }

  const jr = both(before.failedJourneys, now.failedJourneys);
  if (jr && jr[0] !== jr[1]) out.push({ id: `journeys:${jr[0]}:${jr[1]}`, kind: "journeys", tone: jr[1] < jr[0] ? "good" : "bad", title: "Failed release checks: {from} → {to}", params: { from: jr[0], to: jr[1] }, route: "/release", source: "Release journeys" });

  const dc = both(before.pendingApprovals, now.pendingApprovals);
  if (dc && dc[0] !== dc[1]) out.push({ id: `decisions:${dc[0]}:${dc[1]}`, kind: "decisions", tone: "neutral", title: "Decisions waiting: {from} → {to}", params: { from: dc[0], to: dc[1] }, route: "/approvals", source: "Approvals" });

  return out;
}
