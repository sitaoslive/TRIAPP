import { requireOptionalNativeModule } from "expo";
import type * as ExpoSpeechModule from "expo-speech";
import { Platform } from "react-native";

import { type PhoneVoice, pickVoice, rankVoices, sayInParts, type VoicePace, type VoiceTone, voiceTuning } from "./voicePick";

const Tts: typeof ExpoSpeechModule | null =
  Platform.OS === "web" || requireOptionalNativeModule("ExpoSpeech") ? require("expo-speech") : null;

/** Read-aloud uses the phone's own voice. The server returns text only, so no audio is fetched from any provider. */
export const speechPlaybackAvailable = Tts !== null;

let voices: PhoneVoice[] = [];
let chosen: string | null = null;
let loading: Promise<PhoneVoice[]> | null = null;

/** The English voices this phone has, most natural first. Read once; a browser may answer empty at first, so it is asked again. */
export function loadVoices(): Promise<PhoneVoice[]> {
  if (!Tts) return Promise.resolve([]);
  if (voices.length > 0) return Promise.resolve(rankVoices(voices));
  loading ??= Tts.getAvailableVoicesAsync()
    .then((list) => { voices = list.map((v) => ({ identifier: v.identifier, name: v.name, language: v.language, quality: String(v.quality ?? "") })); return rankVoices(voices); })
    .catch(() => [])
    .finally(() => { loading = null; });
  return loading;
}

/** The voice the owner picked under Alerts; null means "the most natural one this phone has". */
export function setChosenVoice(identifier: string | null): void { chosen = identifier; }

let tuning = voiceTuning("natural", "natural");
/** How fast and how high APEX speaks, as the owner set it under Alerts. */
export function setVoiceTuning(pace: VoicePace, tone: VoiceTone): void { tuning = voiceTuning(pace, tone); }

export function speak(textToSay: string, language: "es" | "en", handlers: { onDone: () => void; onError: () => void }): boolean {
  if (!Tts) return false;
  const tts = Tts;
  const say = () => {
    const voice = pickVoice(voices, chosen);
    const parts = sayInParts(textToSay);
    if (parts.length === 0) { handlers.onDone(); return; }
    parts.forEach((part, index) => {
      const last = index === parts.length - 1;
      tts.speak(part, {
        language: voice?.language ?? "en-US", voice: voice?.identifier,
        rate: tuning.rate, pitch: tuning.pitch,
        onDone: last ? handlers.onDone : undefined, onStopped: last ? handlers.onDone : undefined, onError: last ? handlers.onError : undefined,
      });
    });
  };
  try {
    if (voices.length > 0) say();
    else void loadVoices().then(() => { try { say(); } catch { handlers.onError(); } });
    return true;
  } catch {
    handlers.onError();
    return false;
  }
}

export function stopSpeaking(): void {
  try { void Tts?.stop(); } catch { /* nothing playing */ }
}
