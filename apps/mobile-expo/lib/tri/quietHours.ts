import { isPace, isTone, type VoicePace, type VoiceTone } from "./voicePick";

/**
 * Alerts on this phone. The owner chooses whether TRI may alert at all and which hours stay quiet. The defaults
 * match the TRIAPP server's own quiet hours (20:00 to 06:00 in its proactive evaluator), so phone and server agree.
 */
export interface AlertSettings {
  enabled: boolean; quietStart: number; quietEnd: number; speakBriefing: boolean;
  /** APEX says aloud what needs the owner while the app is open. On unless the owner turns it off. */
  speakUp: boolean;
  /** Something that needs the owner takes over the screen, like an incoming call, while the app is open. */
  callScreen: boolean;
  /** The voice the owner picked; null lets the app use the most natural voice the phone has. */
  voiceId: string | null;
  /** How fast and how high APEX speaks. */
  voicePace: VoicePace; voiceTone: VoiceTone;
}

export const DEFAULT_ALERTS: AlertSettings = { enabled: false, quietStart: 20, quietEnd: 6, speakBriefing: false, speakUp: true, callScreen: true, voiceId: null, voicePace: "natural", voiceTone: "natural" };

const hourOk = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23;

/** Stored settings read back; anything unreadable falls back to alerts off, never to alerts on. */
export function parseAlertSettings(raw: string | null): AlertSettings {
  if (!raw) return DEFAULT_ALERTS;
  try {
    const v = JSON.parse(raw) as Partial<AlertSettings>;
    return {
      enabled: v.enabled === true,
      quietStart: hourOk(v.quietStart) ? v.quietStart : DEFAULT_ALERTS.quietStart,
      quietEnd: hourOk(v.quietEnd) ? v.quietEnd : DEFAULT_ALERTS.quietEnd,
      speakBriefing: v.speakBriefing === true,
      speakUp: v.speakUp !== false,
      callScreen: v.callScreen !== false,
      voiceId: typeof v.voiceId === "string" && v.voiceId ? v.voiceId : null,
      voicePace: isPace(v.voicePace) ? v.voicePace : "natural",
      voiceTone: isTone(v.voiceTone) ? v.voiceTone : "natural",
    };
  } catch {
    return DEFAULT_ALERTS;
  }
}

/** Quiet from `start` up to, not including, `end`; the window may cross midnight. Equal hours mean no quiet time. */
export function inQuietHours(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/**
 * Whether something TRI noticed may light the phone up now. Only what is urgent breaks through quiet hours, as on
 * the server; everything else waits inside the app.
 */
export function alertDecision(level: "critical" | "high" | "normal", hour: number, settings: AlertSettings): "notify" | "wait_quiet" | "in_app_only" | "off" {
  if (!settings.enabled) return "off";
  if (level === "normal") return "in_app_only";
  if (level !== "critical" && inQuietHours(hour, settings.quietStart, settings.quietEnd)) return "wait_quiet";
  return "notify";
}

export const stepHour = (hour: number, by: number): number => (((hour + by) % 24) + 24) % 24;
export const hourLabel = (hour: number): string => `${String(hour).padStart(2, "0")}:00`;

/**
 * Whether APEX may speak up or take over the screen for something it just noticed, while the app is open. Notes
 * never interrupt; during quiet hours only what is urgent does.
 */
export function interruptDecision(level: "critical" | "high" | "normal", hour: number, settings: AlertSettings): { speak: boolean; call: boolean } {
  if (level === "normal") return { speak: false, call: false };
  if (level !== "critical" && inQuietHours(hour, settings.quietStart, settings.quietEnd)) return { speak: false, call: false };
  return { speak: settings.speakUp, call: settings.callScreen };
}

/** How long before a decision runs out the phone reminds the owner, even when the app is closed. */
export const REMIND_BEFORE_MS = 30 * 60_000;

/**
 * Reminders the phone itself can ring without the server: one for each waiting decision, half an hour before it
 * runs out. None when alerts are off, when the moment has passed, or when it falls inside quiet hours.
 */
export function expiryReminders(
  approvals: { id: string; status: string; expiresAt?: string | null }[] | null, nowMs: number, settings: AlertSettings,
  hourOf: (ms: number) => number = (ms) => new Date(ms).getHours(),
): { id: string; atMs: number }[] {
  if (!settings.enabled) return [];
  const out: { id: string; atMs: number }[] = [];
  for (const a of approvals ?? []) {
    if (a.status !== "pending" || !a.expiresAt) continue;
    const expires = Date.parse(a.expiresAt);
    if (!Number.isFinite(expires)) continue;
    const atMs = expires - REMIND_BEFORE_MS;
    if (atMs <= nowMs + 60_000) continue;
    if (inQuietHours(hourOf(atMs), settings.quietStart, settings.quietEnd)) continue;
    out.push({ id: a.id, atMs });
  }
  return out.sort((x, y) => x.atMs - y.atMs);
}
