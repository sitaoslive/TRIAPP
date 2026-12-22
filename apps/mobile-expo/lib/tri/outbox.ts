/**
 * Messages to APEX that could not be delivered, kept on this phone. The command route now
 * accepts a repeat-safe idempotency key (BT-14): a held message that carries one can be
 * sent again with the same key and the server replays the first result instead of running
 * it twice, so canAutoRetry() is true for those. A held message without a key (written by
 * an older build, or spoken — the voice route has no key) is never sent again on its own:
 * it goes only when the owner sends it.
 */
export type HeldState = "held" | "uncertain";

export interface HeldMessage {
  id: string; workspaceId: string; text: string; viaVoice: boolean; createdAt: number;
  state: HeldState; triedAt?: number;
  /** Repeat-safe key for POST /v1/jarvis/command; the server dedups on it (BT-14). */
  idempotencyKey?: string;
}

export const MAX_HELD = 20;
export const outboxKey = (scope: string) => `tri.apex:${scope}:~outbox`;

/** A fresh idempotency key, shaped like http.ts's request ids and within the server's 8..200 chars. */
export function newIdempotencyKey(): string {
  const hex = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
  return `tri-idem-${Date.now().toString(36)}-${hex()}${hex()}`;
}

const usableKey = (key: unknown): key is string =>
  typeof key === "string" && key.length >= 8 && key.length <= 200;

/** The same message, with a key minted if it does not already carry a usable one. */
export function ensureIdempotencyKey(message: HeldMessage): HeldMessage {
  return usableKey(message.idempotencyKey) ? message : { ...message, idempotencyKey: newIdempotencyKey() };
}

/**
 * True when resending cannot run the command twice: the message carries the key its
 * first attempt used (or will use), and the server dedups on that key. Without a key
 * a resend could execute twice, so it stays the owner's explicit choice.
 */
export function canAutoRetry(message: HeldMessage): boolean {
  return usableKey(message.idempotencyKey);
}

export function parseOutbox(raw: string | null): HeldMessage[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value
      .filter((m): m is HeldMessage =>
        typeof m === "object" && m !== null && typeof (m as HeldMessage).id === "string" && typeof (m as HeldMessage).workspaceId === "string"
        && typeof (m as HeldMessage).text === "string" && (m as HeldMessage).text.trim().length > 0
        && ((m as HeldMessage).state === "held" || (m as HeldMessage).state === "uncertain"))
      // Preserve a usable idempotency key across storage; drop anything else in that field.
      .map((m) => {
        if (usableKey(m.idempotencyKey) || !("idempotencyKey" in m)) return m;
        const copy = { ...m };
        delete copy.idempotencyKey;
        return copy;
      })
      .slice(-MAX_HELD);
  } catch {
    return [];
  }
}

/** Before sending: with no connection the message is kept instead of sent, so it is known not to have left. */
export function holdBeforeSending(reachable: boolean | null): boolean {
  return reachable === false;
}

/**
 * After a failed send: when the connection dropped or the server never answered, the message may or may not have
 * arrived. Any answer from the server, even a refusal, is a known outcome and nothing is kept.
 */
export function holdAfterFailure(kind: string): HeldState | null {
  return kind === "offline" || kind === "timeout" ? "uncertain" : null;
}

export function addHeld(list: HeldMessage[], message: HeldMessage): HeldMessage[] {
  const next = [...list.filter((m) => m.id !== message.id), message];
  return next.length > MAX_HELD ? next.slice(next.length - MAX_HELD) : next;
}

export const removeHeld = (list: HeldMessage[], id: string): HeldMessage[] => list.filter((m) => m.id !== id);

export function heldCounts(list: HeldMessage[], workspaceId?: string): { held: number; uncertain: number } {
  const mine = workspaceId ? list.filter((m) => m.workspaceId === workspaceId) : list;
  return { held: mine.filter((m) => m.state === "held").length, uncertain: mine.filter((m) => m.state === "uncertain").length };
}
