/**
 * Build environment identity. The app never talks to production unless the build says so explicitly.
 * EXPO_PUBLIC_* values ship in the bundle, so only non-secret configuration lives here.
 */
export type TriEnvironment = "sandbox" | "production";

export const TRI_ENV: TriEnvironment = process.env.EXPO_PUBLIC_TRI_ENV === "production" ? "production" : "sandbox";

/** The server this build talks to. Set at build time only; an empty value puts the app in demo mode. */
export const DEFAULT_API_URL: string = (process.env.EXPO_PUBLIC_TRI_API_URL ?? "").trim();

export const APP_ID_NOTE =
  "Development build identity. The original package studio.trinityai.tri is not reused until its signing certificate is verified.";
