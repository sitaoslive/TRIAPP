export type Language = "es" | "en";

/**
 * The app is English only (owner's decision, 2026-12-22). `tr` and `T` stay as the single place screen text passes
 * through, filling in {values}; words from the server are shown exactly as sent. `Language` remains because the
 * TRIAPP server takes a language for briefings and voice, and the app always asks for English.
 */
export const APP_LANGUAGE: Language = "en";

export function setLanguage(_language: Language): void { /* English only */ }

export function getLanguage(): Language {
  return APP_LANGUAGE;
}

export type Params = Record<string, string | number>;

export function translate(_language: Language, text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in params ? String(params[key]) : whole));
}

/** Screen text with its values filled in. */
export function tr(text: string, params?: Params): string {
  return translate(APP_LANGUAGE, text, params);
}
