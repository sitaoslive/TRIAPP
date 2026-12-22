import { validateBaseUrl } from "./baseUrl";
import { DEFAULT_API_URL, TRI_ENV } from "./env";

/**
 * The server address is fixed by the build (EXPO_PUBLIC_TRI_API_URL) and checked once. The owner can never type an
 * address into the app, so the session token cannot be sent anywhere else.
 */
export const CONFIGURED_SERVER = validateBaseUrl(DEFAULT_API_URL, TRI_ENV);

/**
 * With no valid server address in the build, the app runs as a demonstration: every figure is synthetic and
 * labelled, and nothing that changes state can be sent.
 */
export const DEMO = !CONFIGURED_SERVER.ok;

export const SERVER_HOST: string | null = CONFIGURED_SERVER.ok ? CONFIGURED_SERVER.url.replace(/^https?:\/\//, "") : null;
