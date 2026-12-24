import { createHash, randomUUID } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import { routeJarvisMessage } from "./command-center.js";

/**
 * Muse ↔ Jarvis bridge queue — governed, enhance-only.
 *
 * Jarvis enqueues a message; the Muse operator (owner session, cron/hook
 * poll) claims it, executes inside Dani's gates, and writes the result
 * back; Jarvis polls the message for the reply. Publish/send/spend/
 * production intents are never queued as executable work — they return
 * approval_required and must go through the exact one-tap approval lane.
 *
 * Honest limits: single-instance in-memory store (staging today), capped,
 * TTL-pruned, idempotent on client key. It resets on deploy; a durable
 * DB store is the named next step before any production claim. No new
 * secret is introduced: every route requires the owner session.
 */

export type BridgeStatus =
  | "queued" | "claimed" | "completed" | "failed" | "approval_required";

export interface BridgeMessage {
  id: string;
  workspaceId: string;
  text: string;
  route: string;
  status: BridgeStatus;
  idempotencyKey: string;
  createdAt: string;
  claimedAt: string | null;
  completedAt: string | null;
  result: string | null;
  evidence: string | null;
}

const MAX_QUEUE = 100;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 2000;
const MAX_RESULT = 4000;

const store = new Map<string, BridgeMessage>();
const byIdempotency = new Map<string, string>();

function prune(now = Date.now()): void {
  for (const [id, m] of store) {
    if (now - Date.parse(m.createdAt) > TTL_MS) {
      store.delete(id);
      byIdempotency.delete(m.idempotencyKey);
    }
  }
}

export function bridgeStatus() {
  prune();
  const counts: Record<BridgeStatus, number> = {
    queued: 0, claimed: 0, completed: 0, failed: 0, approval_required: 0,
  };
  for (const m of store.values()) counts[m.status] += 1;
  return {
    mode: "governed_queue_poll_writeback" as const,
    store: "single_instance_memory_resets_on_deploy" as const,
    durableStore: false,
    liveOperatorPoll: false,
    counts,
    next: "claude_operator_cron_poll_then_durable_db_store",
  };
}

export function enqueueBridgeMessage(input: {
  workspaceId: string; text: string; idempotencyKey?: string | undefined;
}): { message: BridgeMessage; deduplicated: boolean } {
  prune();
  const text = input.text.trim();
  if (!text) throw new ValidationError("bridge message text is required");
  if (text.length > MAX_TEXT) {
    throw new ValidationError(`bridge message exceeds ${MAX_TEXT} characters`);
  }
  const key = (input.idempotencyKey?.trim() ||
    createHash("sha256").update(`${input.workspaceId}:${text}`).digest("hex"))
    .slice(0, 128);
  const existingId = byIdempotency.get(key);
  if (existingId) {
    const existing = store.get(existingId);
    if (existing) return { message: existing, deduplicated: true };
  }
  if (store.size >= MAX_QUEUE) {
    throw new ValidationError("bridge queue is full; operator poll required");
  }
  const routing = routeJarvisMessage(text);
  const approval = routing.route === "approval_required";
  const message: BridgeMessage = {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    text,
    route: routing.route,
    status: approval ? "approval_required" : "queued",
    idempotencyKey: key,
    createdAt: new Date().toISOString(),
    claimedAt: null,
    completedAt: null,
    result: approval
      ? "That publishes, sends, spends or deploys — it needs Dani's exact one-tap approval, not bridge execution."
      : null,
    evidence: approval ? "governed_approval_gate" : null,
  };
  store.set(message.id, message);
  byIdempotency.set(key, message.id);
  return { message, deduplicated: false };
}

/** Operator poll: returns queued messages for a workspace, oldest first.
 * Polling never claims; claim is explicit so a crashed poll loses nothing. */
export function pollBridgeQueue(workspaceId: string, limit = 10): BridgeMessage[] {
  prune();
  return [...store.values()]
    .filter((m) => m.workspaceId === workspaceId && m.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, Math.min(Math.max(limit, 1), 25));
}

export function claimBridgeMessage(id: string): BridgeMessage {
  prune();
  const m = store.get(id);
  if (!m) throw new ValidationError("bridge message not found");
  if (m.status === "claimed") return m; // idempotent re-claim by operator
  if (m.status !== "queued") {
    throw new ValidationError(`bridge message is ${m.status}, not claimable`);
  }
  m.status = "claimed";
  m.claimedAt = new Date().toISOString();
  return m;
}

export function writeBackBridgeResult(input: {
  id: string; result: string; evidence?: string | undefined; failed?: boolean | undefined;
}): BridgeMessage {
  prune();
  const m = store.get(input.id);
  if (!m) throw new ValidationError("bridge message not found");
  const result = input.result.trim();
  if (!result) throw new ValidationError("bridge result is required");
  if (result.length > MAX_RESULT) {
    throw new ValidationError(`bridge result exceeds ${MAX_RESULT} characters`);
  }
  if (m.status === "completed" || m.status === "failed") {
    if (m.result === result) return m; // idempotent replay
    throw new ValidationError("bridge message already finalized with a different result");
  }
  if (m.status !== "claimed") {
    throw new ValidationError(`bridge message is ${m.status}; claim before write-back`);
  }
  m.status = input.failed ? "failed" : "completed";
  m.result = result;
  m.evidence = input.evidence?.trim().slice(0, 500) || "operator_writeback";
  m.completedAt = new Date().toISOString();
  return m;
}

export function getBridgeMessage(id: string): BridgeMessage {
  prune();
  const m = store.get(id);
  if (!m) throw new ValidationError("bridge message not found");
  return m;
}

/** Test-only reset so suites never leak queue state between cases. */
export function resetBridgeQueueForTests(): void {
  store.clear();
  byIdempotency.clear();
}
