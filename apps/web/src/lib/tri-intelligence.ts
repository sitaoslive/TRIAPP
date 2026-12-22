import { apiFetch, type JarvisCommandApiResponse } from "./api-client";

export type Turn = { role: "user" | "assistant"; text: string; intent?: string };
export type Activity = { id: string; type: string; summary: string; timestamp: string };
export type Decision = { id: string; title: string; kind: string; reason: string | null };
export type Goal = { id: string; businessObjective: string; status: string; progressPct: number; nextAction: string };
export type Approval = { id: string; actionType: string; summary: string; estimatedCostCents: number; targetId: string; payloadHash: string | null; expiresAt: string | null };
export type Memory = { id: string; category: string; content: string; sensitivity: string };
export interface TriScope { base: string; workspaceId: string; token: string }

export async function triRequest<T>(scope: TriScope, path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const result = await apiFetch(scope.base.replace(/\/$/, "") + path, {
    method: body ? "POST" : "GET", cache: "no-store",
    headers: { authorization: `Bearer ${scope.token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), ...(signal ? { signal } : {}),
  }, body ? 60_000 : 20_000);
  if (!result.ok) throw new Error(`TRI request failed (HTTP ${result.status}). No success is confirmed.`);
  return await result.json() as T;
}
const query = (scope: TriScope) => `workspaceId=${encodeURIComponent(scope.workspaceId)}`;
export function sendTriTurn(scope: TriScope, command: string, conversation?: { language: "en" | "es"; history: Turn[] }, signal?: AbortSignal) {
  return triRequest<JarvisCommandApiResponse>(scope, "/v1/jarvis/command", {
    workspaceId: scope.workspaceId, command,
    ...(conversation ? { conversation: { externalConsent: true, language: conversation.language,
      history: conversation.history.slice(-8).map(({ role, text }) => ({ role, text: text.slice(0, 2000) })) } } : {}),
  }, signal);
}
export const getDecisions = (scope: TriScope, signal?: AbortSignal) => triRequest<{ decisions: Decision[]; followUpsDue: Decision[] }>(scope, `/v1/apex/decisions?${query(scope)}`, undefined, signal);
export const getGoals = (scope: TriScope, signal?: AbortSignal) => triRequest<{ goals: Goal[] }>(scope, `/v1/intelligence/goals?${query(scope)}`, undefined, signal);
export const getApprovals = (scope: TriScope, signal?: AbortSignal) => triRequest<{ approvals: Approval[] }>(scope, `/v1/approvals?${query(scope)}&status=pending`, undefined, signal);
export type LearningObservation = { id: string; outcome: string; status: string; observation: string; lessonLearned: string; proposedAction: string; evidenceRef: string; createdAt: string };
export const getLearningObservations = (scope: TriScope, signal?: AbortSignal) => triRequest<{ records: LearningObservation[] }>(scope, `/v1/learning/records?${query(scope)}`, undefined, signal);
export const getMemories = (scope: TriScope) => triRequest<{ records: Memory[] }>(scope, `/v1/memory?${query(scope)}`);
export async function getActivity(scope: TriScope, signal?: AbortSignal): Promise<Activity[]> {
  const result = await apiFetch(`${scope.base.replace(/\/$/, "")}/v1/events/stream?${query(scope)}&once=true`, {
    headers: { authorization: `Bearer ${scope.token}` }, cache: "no-store", ...(signal ? { signal } : {}),
  });
  if (!result.ok || !result.headers.get("content-type")?.includes("text/event-stream")) throw new Error("Activity unavailable");
  return parseActivity(await result.text(), scope.workspaceId);
}
export function parseActivity(raw: string, workspaceId: string): Activity[] {
  const events = new Map<string, Activity>();
  for (const frame of raw.split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n");
    if (!data) continue;
    try {
      const evt = JSON.parse(data);
      if (evt.workspaceId !== workspaceId || typeof evt.eventId !== "string" ||
          typeof evt.eventType !== "string" || typeof evt.occurredAt !== "string" ||
          evt.eventType === "proactive.notification.deferred") continue;
      // Only show explicitly queued notification summaries; never expose arbitrary event payloads.
      const summary = evt.eventType === "proactive.notification.queued" && evt.payload?.origin === "trusted_outbox" && typeof evt.payload?.summary === "string"
        ? evt.payload.summary.slice(0, 500) : evt.eventType.replaceAll(".", " ");
      events.set(evt.eventId, { id: evt.eventId, type: evt.eventType, summary, timestamp: evt.occurredAt });
    } catch { /* Ignore malformed frames; never present them as evidence. */ }
  }
  return [...events.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 25);
}
