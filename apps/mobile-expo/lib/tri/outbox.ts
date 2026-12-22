/**
 * Messages to APEX that could not be delivered, kept on this phone. TRIAPP's command route accepts no repeat-safe
 * key from the phone (ticket BT-14), so nothing here is ever sent again on its own: a held message goes only when
 * the owner sends it, and one whose answer was lost is marked so the owner can check before repeating it.
 */
export type HeldState = "held" | "uncertain";

export interface HeldMessage { id: string; workspaceId: string; text: string; viaVoice: boolean; createdAt: number; state: HeldState; triedAt?: number }

export const MAX_HELD = 20;
export const outboxKey = (scope: string) => `tri.apex:${scope}:~outbox`;

export function parseOutbox(raw: string | null): HeldMessage[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((m): m is HeldMessage =>
      typeof m === "object" && m !== null && typeof (m as HeldMessage).id === "string" && typeof (m as HeldMessage).workspaceId === "string"
      && typeof (m as HeldMessage).text === "string" && (m as HeldMessage).text.trim().length > 0
      && ((m as HeldMessage).state === "held" || (m as HeldMessage).state === "uncertain")).slice(-MAX_HELD);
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
