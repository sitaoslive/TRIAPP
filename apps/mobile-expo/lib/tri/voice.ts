import { tr } from "./i18n";
import type { Proposal } from "./proposals";
import type { Signal } from "./proactive";

/**
 * What APEX says aloud, in the phone's own voice. Every fact it speaks is a signal or a proposal the app is already
 * showing; only the greeting and the linking words around it are APEX's own.
 */
const sentence = (text: string) => { const t = text.trim(); return t ? (/[.!?…]$/.test(t) ? t : `${t}.`) : ""; };

export const signalWords = (s: Signal): string => (s.raw ? s.title : tr(s.title, s.params));

/**
 * Screen text made easy to say: abbreviations spoken in full and layout marks turned into pauses. The meaning and
 * every figure stay exactly as shown.
 */
export function speakable(text: string): string {
  return text
    .replace(/\b(\d+)\s*min\b/g, (_, n: string) => `${n} ${n === "1" ? "minute" : "minutes"}`)
    .replace(/\b(\d+)\s*h\b/g, (_, n: string) => `${n} ${n === "1" ? "hour" : "hours"}`)
    .replace(/\bUSD\s*([\d.,]+)/g, "$1 dollars")
    .replace(/\s*[·•|]\s*/g, ", ")
    .replace(/\s*→\s*/g, " to ")
    .replace(/\s*[:;]\s*$/g, "")
    .replace(/[“”"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** How APEX opens, by the hour on the phone. */
export function hello(hour: number): string {
  return hour < 5 ? "Hi, it's APEX." : hour < 12 ? "Good morning, it's APEX." : hour < 18 ? "Good afternoon, it's APEX." : "Good evening, it's APEX.";
}

const lower = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);
const said = (s: Signal) => speakable(signalWords(s));

/** Said when something new needs the owner while the app is open. */
export function spokenLine(first: Signal, more: number): string {
  const parts = [
    tr(first.level === "critical" ? "It's APEX. Sorry to cut in, but this can't wait." : "It's APEX. When you have a moment, I need you for something."),
    sentence(said(first)),
  ];
  if (first.detail) parts.push(sentence(speakable(tr(first.detail, first.detailParams))));
  if (more > 0) parts.push(tr(more === 1 ? "There's one more thing after that." : "There are {n} more things after that.", { n: more }));
  parts.push(tr(first.level === "critical" ? "It's on your screen now." : "It's on your screen whenever you're ready."));
  return parts.filter(Boolean).join(" ");
}

/** Said once when the app opens: how many things need the owner, the first of them, and what APEX suggests. */
export function openingLine(signals: Signal[], proposal: Proposal | null, hour: number = new Date().getHours()): string {
  const needs = signals.filter((s) => s.level !== "normal");
  const parts: string[] = [tr(hello(hour))];
  if (needs.length === 0) parts.push(tr("All quiet. Nothing needs you right now."));
  else {
    const first = needs[0]!;
    parts.push(tr(needs.length === 1 ? "Just one thing needs you today." : "{n} things need you today.", { n: needs.length }));
    parts.push(sentence(tr(needs.length === 1 ? "{what}" : "To start with, {what}", { what: needs.length === 1 ? said(first) : lower(said(first)) })));
    if (first.detail) parts.push(sentence(speakable(tr(first.detail, first.detailParams))));
  }
  if (proposal) parts.push(sentence(tr(needs.length === 0 ? "If you'd like a next step, here's what I'd suggest: {what}" : "After that, here's what I'd suggest: {what}", { what: lower(speakable(proposal.raw ? proposal.title : tr(proposal.title, proposal.params))) })));
  parts.push(tr(needs.length === 0 ? "I'll keep watching, and I'll tell you if that changes." : "I'm here when you're ready."));
  return parts.filter(Boolean).join(" ");
}

/** What the owner hears when trying a voice. It is an example and says so. */
export const VOICE_SAMPLE = "Good afternoon, it's APEX. This is only an example. When something needs you, I'll say it like this: just one thing needs you today. A decision runs out in 20 minutes. I'm here when you're ready.";
