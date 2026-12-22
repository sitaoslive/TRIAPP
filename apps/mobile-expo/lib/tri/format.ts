import { getLanguage, tr } from "./i18n";

export const UNKNOWN = "UNKNOWN";

/** Money from integer cents. Missing data is UNKNOWN, never zero. */
export function money(cents: number | null | undefined, currency = "USD"): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return UNKNOWN;
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (abs % 100).toString().padStart(2, "0");
  const symbol = currency === "USD" ? "$" : `${currency} `;
  return `${negative ? "−" : ""}${symbol}${whole}.${fraction}`;
}

export function count(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNKNOWN;
  return Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function percent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return UNKNOWN;
  return `${Math.round(ratio * 100)}%`;
}

export function text(value: unknown): string {
  if (value === null || value === undefined || value === "") return UNKNOWN;
  if (typeof value === "boolean") return value ? tr("Yes") : tr("No");
  return String(value);
}

/** "agent-apex-omni" / "blocked_not_configured" / "cacStatus" → readable words. */
export function humanize(key: string): string {
  const spaced = key.replace(/[_\-.]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  if (!spaced) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function dateTime(iso: string | number | null | undefined, now: Date = new Date()): string {
  if (iso === null || iso === undefined || iso === "") return UNKNOWN;
  const date = typeof iso === "number" ? new Date(iso * (iso < 1e12 ? 1000 : 1)) : new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN;
  const sameDay = date.toDateString() === now.toDateString();
  const time = `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}`;
  if (sameDay) return `${tr("Today")} ${time}`;
  const months = getLanguage() === "es"
    ? ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
    : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${date.getDate()} ${months[date.getMonth()]} ${time}`;
}

export function ago(savedAtMs: number, nowMs: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((nowMs - savedAtMs) / 60000));
  if (minutes < 1) return tr("just now");
  if (minutes < 60) return tr("{n} min ago", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return tr("{n} h ago", { n: hours });
  return tr("{n} d ago", { n: Math.round(hours / 24) });
}

export function greeting(now: Date, language: "es" | "en"): string {
  const hour = now.getHours();
  if (language === "es") return hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}
