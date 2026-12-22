/**
 * Choosing the least robotic voice this phone has. The phone's speech engine ships several voices of very
 * different quality; the default is often the flattest one. Nothing here downloads or sends anything.
 */
export interface PhoneVoice { identifier: string; name: string; language: string; quality?: string | null }

const NATURAL = /natural|neural|premium|enhanced|wavenet|siri|online/i;
const FLAT = /compact|espeak|pico|robot|novelty|eloquence|whisper|bells|bad news|good news|organ|zarvox|trinoids|albert|bahh|boing|bubbles|cellos|jester|superstar|wobble|fred|junior|ralph|kathy/i;
const LIKED = /google us english|google uk english|samantha|ava|allison|zoe|evan|nathan|aria|jenny|guy|libby|sonia|en-us-x-(iom|tpf|sfg|iol)|en-gb-x-(gbb|rjs)/i;

/** How natural a voice is likely to sound; higher is better. Zero or less means it is not offered at all. */
export function voiceScore(v: PhoneVoice): number {
  if (!/^en([-_]|$)/i.test(v.language)) return 0;
  if (FLAT.test(v.name) || FLAT.test(v.identifier)) return 0;
  let score = 1;
  if (/enhanced|premium/i.test(v.quality ?? "")) score += 4;
  if (NATURAL.test(v.name) || NATURAL.test(v.identifier)) score += 4;
  if (LIKED.test(v.name) || LIKED.test(v.identifier)) score += 2;
  if (/network/i.test(v.identifier)) score += 1;
  if (/^en[-_]us/i.test(v.language)) score += 1;
  return score;
}

/** English voices worth offering, most natural first; ties keep a steady order by name. */
export function rankVoices(voices: PhoneVoice[]): PhoneVoice[] {
  const seen = new Set<string>();
  return voices
    .filter((v) => voiceScore(v) > 0 && !seen.has(v.identifier) && !!seen.add(v.identifier))
    .sort((a, b) => voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name));
}

/** The voice to speak with: the owner's choice when the phone still has it, otherwise the most natural one. */
export function pickVoice(voices: PhoneVoice[], chosen: string | null): PhoneVoice | null {
  const ranked = rankVoices(voices);
  return ranked.find((v) => v.identifier === chosen) ?? ranked[0] ?? null;
}

/** A voice's name without the engine's clutter, for the list the owner picks from. */
export const voiceLabel = (v: PhoneVoice): string => v.name.replace(/\s*\((enhanced|premium|natural)\)/i, "").replace(/^Microsoft\s+|\s+Online.*$|\s+-\s+English.*$/gi, "").trim() || v.identifier;

/** Speech is split into sentences so the voice breathes between them instead of running on in one flat line. */
export function sayInParts(text: string): string[] {
  return (text.match(/[^.!?…]+[.!?…]*/g) ?? []).map((part) => part.trim()).filter(Boolean);
}

export type VoicePace = "slow" | "natural" | "fast";
export type VoiceTone = "low" | "natural" | "bright";
const PACE: Record<VoicePace, number> = { slow: 0.84, natural: 0.95, fast: 1.08 };
const TONE: Record<VoiceTone, number> = { low: 0.9, natural: 0.98, bright: 1.06 };
export const isPace = (v: unknown): v is VoicePace => v === "slow" || v === "natural" || v === "fast";
export const isTone = (v: unknown): v is VoiceTone => v === "low" || v === "natural" || v === "bright";

/**
 * Speed and pitch for the phone's speech engine. "Natural" sits a little under the engine's own default, which is
 * what sounds clipped; the other steps stay close enough to it that the voice never turns cartoonish.
 */
export function voiceTuning(pace: VoicePace, tone: VoiceTone): { rate: number; pitch: number } {
  return { rate: PACE[pace], pitch: TONE[tone] };
}
