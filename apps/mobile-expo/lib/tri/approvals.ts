/** Whether the owner may still decide a request. A request past its expiry can no longer be approved from the app. */
export function approvalState(approval: { status: string; expiresAt?: string | null }, nowMs: number): "open" | "expired" | "decided" {
  if (approval.status !== "pending") return approval.status === "expired" ? "expired" : "decided";
  if (approval.expiresAt) {
    const at = Date.parse(approval.expiresAt);
    if (Number.isFinite(at) && at <= nowMs) return "expired";
  }
  return "open";
}

/**
 * After a decision is sent, the list is read again from the server. Only "confirmed" means the server now holds the
 * decision the owner made; anything else is reported as not yet confirmed.
 */
export function readBackDecision(
  list: { id: string; status: string }[] | null, approvalId: string, decision: "approved" | "rejected",
): "confirmed" | "mismatch" | "not_listed" {
  const found = list?.find((a) => a.id === approvalId);
  if (!found) return "not_listed";
  return found.status === decision ? "confirmed" : "mismatch";
}

/**
 * What the owner read on screen must be exactly what the server still holds when the decision is sent. Any change
 * to the action, its target, its cost, its content hash or its expiry means the owner has not seen this version.
 */
export interface Revision {
  status: string; actionType: string; targetId: string; summary: string; estimatedCostCents: number;
  payloadHash?: string | null; expiresAt?: string | null;
}
export function sameRevision(shown: Revision, current: Revision): boolean {
  return shown.actionType === current.actionType && shown.targetId === current.targetId && shown.summary === current.summary
    && shown.estimatedCostCents === current.estimatedCostCents && (shown.payloadHash ?? null) === (current.payloadHash ?? null)
    && (shown.expiresAt ?? null) === (current.expiresAt ?? null);
}

/** Checked against a fresh copy from the server just before a decision is sent. */
export function checkBeforeDeciding(
  shown: Revision & { id: string }, fresh: (Revision & { id: string })[] | null, nowMs: number,
): "ok" | "unreachable" | "gone" | "expired" | "changed" {
  if (fresh === null) return "unreachable";
  const current = fresh.find((a) => a.id === shown.id);
  if (!current || current.status !== "pending") return "gone";
  if (approvalState(current, nowMs) !== "open") return "expired";
  return sameRevision(shown, current) ? "ok" : "changed";
}

/**
 * After a pause or resume, the server's answer is compared with what was asked. When the answer does not state the
 * resulting state, the outcome is "unknown" and the app says so instead of claiming the pause is in force.
 */
export function readBackControl(control: Record<string, unknown> | null | undefined, wantedHalted: boolean): "confirmed" | "mismatch" | "unknown" {
  const halted = control?.halted;
  if (typeof halted !== "boolean") return "unknown";
  return halted === wantedHalted ? "confirmed" : "mismatch";
}

/** The first characters of a content hash, enough for the owner to compare two versions by eye. */
export function shortHash(hash: string | null | undefined): string | null {
  if (!hash) return null;
  const clean = hash.replace(/^sha256:/i, "");
  return clean.length <= 12 ? clean : `${clean.slice(0, 12)}…`;
}

/**
 * TRIAPP now reports halt state live (GET /v1/controls/emergency, BT-07 bound 2026-12-22) and also writes every pause and
 * resume of a workspace to the audit log. The newest of those entries is the last thing the server recorded.
 * It is a record of what was done, not a live reading, and the screens say so.
 */
export function lastRecordedControl(logs: { action: string; createdAt: string; actorId: string }[] | null | undefined): { halted: boolean; at: string; actorId: string } | null {
  let latest: { halted: boolean; at: string; actorId: string } | null = null;
  for (const log of logs ?? []) {
    if (log.action !== "emergency_control.halted" && log.action !== "emergency_control.resumed") continue;
    const when = Date.parse(log.createdAt);
    if (!Number.isFinite(when)) continue;
    if (!latest || when > Date.parse(latest.at)) latest = { halted: log.action === "emergency_control.halted", at: log.createdAt, actorId: log.actorId };
  }
  return latest;
}

export interface ApprovalGroup<A> {
  key: string; name: string;
  /** Set only when the request's target is a business the server lists; otherwise the group is the kind of action. */
  business: { id: string; name: string } | null;
  items: A[]; totalCents: number;
  /** When the first request in the group runs out; null when none carries an expiry. */
  soonest: number | null;
}

/**
 * Waiting requests gathered so several can be read and decided in one sitting. A request belongs to a business only
 * when its target is that business's id; the server's approval carries no other business field, so the rest are
 * gathered by the first word of the action. The group whose first request expires soonest comes first.
 */
export function groupApprovals<A extends { id: string; actionType: string; targetId: string; estimatedCostCents: number; expiresAt?: string | null }>(
  approvals: A[], businesses: { id: string; name: string }[] | null,
): ApprovalGroup<A>[] {
  const groups = new Map<string, ApprovalGroup<A>>();
  for (const a of approvals) {
    const business = businesses?.find((b) => b.id === a.targetId) ?? null;
    const areaWord = a.actionType.split(/[.:]/)[0] || a.actionType;
    const key = business ? `business:${business.id}` : `area:${areaWord}`;
    const group = groups.get(key) ?? { key, name: business ? business.name : areaWord, business: business ? { id: business.id, name: business.name } : null, items: [], totalCents: 0, soonest: null };
    group.items.push(a);
    group.totalCents += Number.isFinite(a.estimatedCostCents) ? a.estimatedCostCents : 0;
    const expires = a.expiresAt ? Date.parse(a.expiresAt) : Number.NaN;
    if (Number.isFinite(expires) && (group.soonest === null || expires < group.soonest)) group.soonest = expires;
    groups.set(key, group);
  }
  const far = Number.MAX_SAFE_INTEGER;
  for (const g of groups.values()) g.items.sort((x, y) => (x.expiresAt ? Date.parse(x.expiresAt) : far) - (y.expiresAt ? Date.parse(y.expiresAt) : far));
  return [...groups.values()].sort((x, y) => (x.soonest ?? far) - (y.soonest ?? far) || x.name.localeCompare(y.name));
}

/**
 * Whether a request would cost more than its business may spend in a day. Approvals are in USD cents, so the two
 * are compared only when the business's cap is in USD; otherwise the answer is unknown (null), not "fine".
 */
export function overDailyCap(estimatedCostCents: number, budget: { dailySpendCapMinor: number; currency: string } | null | undefined): boolean | null {
  if (!budget || budget.currency !== "USD" || !Number.isFinite(estimatedCostCents) || !Number.isFinite(budget.dailySpendCapMinor)) return null;
  return estimatedCostCents > budget.dailySpendCapMinor;
}

const CONTEXT: [RegExp, { route: string; label: string }][] = [
  [/kdp|book|publish/i, { route: "/products", label: "See the book" }],
  [/product|offer|listing|marketplace|commerce|checkout|price/i, { route: "/selling", label: "See what we sell" }],
  [/youtube|video/i, { route: "/youtube", label: "See the video plans" }],
  [/outreach|prospect|acquisition|campaign|marketing|growth|lead/i, { route: "/growth", label: "See the prospects" }],
  [/quant|trade|trading/i, { route: "/quant-desk", label: "See the trading desk" }],
  [/venture/i, { route: "/ventures", label: "See the ventures" }],
  [/learning/i, { route: "/learning", label: "See what APEX learned" }],
  [/skill|workflow/i, { route: "/skills", label: "See the skills" }],
];

/**
 * Where the owner can look at what a request is about before deciding. Worked out from the action's own name; a
 * request whose action matches nothing known gets no link rather than a guess.
 */
export function approvalContext(actionType: string): { route: string; label: string } | null {
  return CONTEXT.find(([pattern]) => pattern.test(actionType))?.[1] ?? null;
}
