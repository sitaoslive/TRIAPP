import { useSyncExternalStore } from "react";

import { defineNotifications } from "@/lib/os/notifications";

import { type AlertSettings, DEFAULT_ALERTS, parseAlertSettings } from "./quietHours";
import { prefs } from "./storage";
import { setChosenVoice, setVoiceTuning } from "./tts";

/**
 * The two kinds of alert TRI raises on this phone. Their text never carries details: on a locked screen the alert
 * only says that TRI needs the owner, and the detail is read inside the app after unlock.
 */
export const phoneAlerts = defineNotifications({
  urgent: { label: "TRI · Urgent", interruption: "timeSensitive", hiddenPreview: "TRI" },
  attention: { label: "TRI · Needs you", interruption: "active", hiddenPreview: "TRI" },
});

const KEY = "tri.alerts.v1";
let current: AlertSettings = DEFAULT_ALERTS;
let loaded = false;
let settled = false;
const listeners = new Set<() => void>();

function load(): void {
  if (loaded) return;
  loaded = true;
  void prefs.get(KEY).then((raw) => { current = parseAlertSettings(raw); setChosenVoice(current.voiceId); setVoiceTuning(current.voicePace, current.voiceTone); settled = true; listeners.forEach((l) => l()); });
}

/** False until the owner's stored choices have been read; nothing is spoken or raised before then. */
export const alertSettingsLoaded = (): boolean => settled;

export function setAlertSettings(patch: Partial<AlertSettings>): void {
  current = { ...current, ...patch };
  setChosenVoice(current.voiceId); setVoiceTuning(current.voicePace, current.voiceTone);
  void prefs.set(KEY, JSON.stringify(current));
  listeners.forEach((l) => l());
}

/** The owner's alert choices, kept on this phone. Off until they turn alerts on. */
export function useAlertSettings(): AlertSettings {
  load();
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current, () => current);
}
