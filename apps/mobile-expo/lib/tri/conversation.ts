import type { TJarvisResult } from "./schemas";

export interface ChatMessage {
  id: string;
  role: "owner" | "apex";
  text: string;
  at: number;
  viaVoice?: boolean;
  /** Present on APEX answers that came from the server. */
  result?: Pick<TJarvisResult, "intent" | "language" | "executedDeterministically"> & { data?: Record<string, unknown> };
  /** Present when no answer arrived; says what is and is not known about the request. */
  failure?: { title: string; next: string; uncertain: boolean };
}

export const MAX_MESSAGES = 200;

export function conversationKey(scope: string, workspaceId: string): string {
  return `tri.apex:${scope}:${workspaceId}`;
}

export function appendMessage(list: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const next = [...list, message];
  return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next;
}

export function parseConversation(raw: string | null): ChatMessage[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(
      (m): m is ChatMessage =>
        typeof m === "object" && m !== null && typeof (m as ChatMessage).id === "string" &&
        ((m as ChatMessage).role === "owner" || (m as ChatMessage).role === "apex") && typeof (m as ChatMessage).text === "string",
    );
  } catch {
    return [];
  }
}

export function searchConversation(list: ChatMessage[], query: string): ChatMessage[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((m) => m.text.toLowerCase().includes(q) || (m.result?.intent ?? "").toLowerCase().includes(q));
}

/** Intents where the server says the owner must decide before anything happens. */
export function needsApproval(intent: string | undefined): boolean {
  return intent === "REQUIRES_OWNER_APPROVAL";
}

/**
 * A request that changes things is never sent twice automatically. When the answer is lost (timeout, connection
 * dropped), the outcome on the server is unknown and the owner is told so.
 */
export function failureFor(kind: string): { uncertain: boolean } {
  return { uncertain: kind === "timeout" || kind === "offline" || kind === "cancelled" };
}
