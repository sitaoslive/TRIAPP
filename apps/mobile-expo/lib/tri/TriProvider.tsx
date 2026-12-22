import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { type Api, createApi } from "./api";
import { type BaseUrlResult, validateBaseUrl } from "./baseUrl";
import { createDemoApi } from "./demo/api";
import { type Language, setLanguage as setI18nLanguage } from "./i18n";
import { CONFIGURED_SERVER, DEMO } from "./mode";
import { type BiometricAvailability, biometricAvailability, confirmWithBiometrics } from "./biometric";
import { TRI_ENV, type TriEnvironment } from "./env";
import { asTriError, TriError } from "./errors";
import { createHttp } from "./http";
import { clearResourceCache } from "./resourceCache";
import { isExpired, parseStoredSession, type Session, sessionFromIssue, shouldLock, shouldRefresh } from "./session";
import { prefs, secureStorage } from "./storage";
import type { TWorkspace } from "./schemas";

export type TriStatus = "booting" | "signedOut" | "locked" | "active";
export type { Language };
export interface WorkspaceEntry { workspace: TWorkspace; role: string }

interface TriContextValue {
  status: TriStatus;
  env: TriEnvironment;
  /** No server is connected: everything shown is synthetic and no action can be sent. */
  demo: boolean;
  baseUrl: string | null;
  userId: string | null;
  expiresAtMs: number | null;
  /** Why the owner is on the sign-in screen, when it was not their choice. */
  notice: string | null;
  /** null until the first call has been attempted. */
  reachable: boolean | null;
  api: Api;
  language: Language;
  setLanguage: (language: Language) => void;
  biometric: BiometricAvailability;
  workspaces: WorkspaceEntry[] | null;
  workspacesError: TriError | null;
  reloadWorkspaces: () => void;
  workspace: WorkspaceEntry | null;
  selectWorkspace: (workspaceId: string) => void;
  /** A key that changes with the signed-in user and server, so cached data never crosses accounts. */
  scope: string;
  checkBaseUrl: (raw: string) => BaseUrlResult;
  signIn: (input: { email: string; password: string }) => Promise<void>;
  signOut: () => Promise<void>;
  unlock: () => Promise<boolean>;
  /** Re-confirm identity before a consequential action. "unavailable" means this device has no biometrics set up. */
  confirmSensitive: (reason: string) => Promise<"confirmed" | "cancelled" | "unavailable">;
}

const TriContext = createContext<TriContextValue | null>(null);

const KEY_SESSION = "tri.session.v1";
const KEY_WORKSPACE = "tri.workspace";

export function TriProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<TriStatus>("booting");
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  // English only: the stored choice from older versions is ignored.
  const language: Language = "en";
  const [biometric, setBiometric] = useState<BiometricAvailability>("unsupported");
  const [workspaces, setWorkspaces] = useState<WorkspaceEntry[] | null>(null);
  const [workspacesError, setWorkspacesError] = useState<TriError | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspacesTick, setWorkspacesTick] = useState(0);

  const baseUrlRef = useRef<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const backgroundedAt = useRef<number | null>(null);
  const refreshing = useRef(false);
  const endSessionRef = useRef<(message: string | null) => void>(() => {});

  const languageRef = useRef<Language>("en");
  languageRef.current = language;
  setI18nLanguage(language);

  const api = useMemo(
    () =>
      DEMO ? createDemoApi(() => languageRef.current) : createApi(
        createHttp({
          baseUrl: () => baseUrlRef.current,
          token: () => sessionRef.current?.token ?? null,
          onAuthLost: () => endSessionRef.current("Your session ended. Sign in again."),
          onReachability: (ok) => setReachable(ok),
        }),
      ),
    [],
  );

  const applySession = useCallback((next: Session | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const endSession = useCallback(
    (message: string | null) => {
      const previous = sessionRef.current;
      applySession(null);
      setWorkspaces(null);
      setWorkspacesError(null);
      setNotice(message);
      setStatus("signedOut");
      void secureStorage.remove(KEY_SESSION);
      if (previous) void clearResourceCache(`${previous.userId}@${baseUrlRef.current ?? ""}`);
    },
    [applySession],
  );
  endSessionRef.current = endSession;

  // Boot: restore settings and, when still valid, the stored session behind the device lock.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [storedWorkspace, storedSession, bio] = await Promise.all([
        prefs.get(KEY_WORKSPACE), secureStorage.get(KEY_SESSION), biometricAvailability(),
      ]);
      if (cancelled) return;
      // The address comes from the build only; one typed in an older version of the app is ignored.
      const url = CONFIGURED_SERVER.ok ? CONFIGURED_SERVER.url : null;
      baseUrlRef.current = url;
      setBaseUrl(url);
      setWorkspaceId(storedWorkspace);
      setBiometric(bio);
      if (DEMO) {
        applySession({ token: "demo", userId: "demo-owner", expiresAtMs: Number.MAX_SAFE_INTEGER });
        setStatus("active");
        return;
      }
      const restored = parseStoredSession(storedSession);
      if (!url || isExpired(restored, Date.now())) {
        if (restored) {
          void secureStorage.remove(KEY_SESSION);
          setNotice("Your session expired while the app was closed. Sign in again.");
        }
        setStatus("signedOut");
        return;
      }
      applySession(restored);
      setStatus(bio === "available" ? "locked" : "active");
    })();
    return () => { cancelled = true; };
  }, [applySession]);

  // Keep the 15-minute token alive while the app is open; the server rotates it and revokes the old one.
  useEffect(() => {
    if (status !== "active") return;
    const tick = async () => {
      const current = sessionRef.current;
      const now = Date.now();
      if (isExpired(current, now)) { endSession("Your session expired. Sign in again."); return; }
      if (!shouldRefresh(current, now) || refreshing.current) return;
      refreshing.current = true;
      try {
        const issued = await api.refresh();
        const next = sessionFromIssue(issued, Date.now());
        applySession(next);
        await secureStorage.set(KEY_SESSION, JSON.stringify(next));
      } catch { /* offline: try again on the next tick until the token expires; 401 already ended the session */ }
      finally { refreshing.current = false; }
    };
    void tick();
    const timer = setInterval(() => void tick(), 20_000);
    return () => clearInterval(timer);
  }, [status, api, applySession, endSession]);

  // Background and foreground: expire, lock, then let the server confirm the session.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background" || next === "inactive") {
        if (backgroundedAt.current === null) backgroundedAt.current = Date.now();
        return;
      }
      if (next !== "active") return;
      const since = backgroundedAt.current;
      backgroundedAt.current = null;
      if (!sessionRef.current) return;
      if (isExpired(sessionRef.current, Date.now())) { endSession("Your session expired. Sign in again."); return; }
      if (!DEMO && shouldLock(since, Date.now()) && biometric === "available") setStatus("locked");
    });
    return () => subscription.remove();
  }, [biometric, endSession]);

  // Workspaces the server authorises for this owner; nothing else is ever listed.
  useEffect(() => {
    if (status !== "active") return;
    const controller = new AbortController();
    setWorkspacesError(null);
    api.workspaces({ signal: controller.signal }).then(
      (result) => {
        setWorkspaces(result.workspaces);
        setWorkspaceId((current) => {
          if (current && result.workspaces.some((w) => w.workspace.id === current)) return current;
          const first = result.workspaces[0]?.workspace.id ?? null;
          if (first) void prefs.set(KEY_WORKSPACE, first);
          return first;
        });
      },
      (error) => { if (asTriError(error).kind !== "cancelled") setWorkspacesError(asTriError(error)); },
    );
    return () => controller.abort();
  }, [status, api, workspacesTick, session?.userId]);

  const checkBaseUrl = useCallback((raw: string) => validateBaseUrl(raw, TRI_ENV), []);

  const signIn = useCallback(
    async (input: { email: string; password: string }) => {
      if (!baseUrlRef.current) throw new TriError({ kind: "not_configured", message: "This build has no server address" });
      const issued = await api.login(input.email.trim(), input.password);
      const next = sessionFromIssue(issued, Date.now());
      applySession(next);
      await secureStorage.set(KEY_SESSION, JSON.stringify(next));
      setNotice(null);
      setStatus("active");
    },
    [api, applySession],
  );

  const signOut = useCallback(async () => {
    if (DEMO) return;
    // The server revokes the token and this owner's push tokens; local state is cleared whatever it answers.
    try { if (sessionRef.current) await api.logout(); } catch { /* cleared locally below */ }
    endSession(null);
  }, [api, endSession]);

  const unlock = useCallback(async () => {
    if (!(await confirmWithBiometrics("Unlock TRI"))) return false;
    if (isExpired(sessionRef.current, Date.now())) { endSession("Your session expired. Sign in again."); return false; }
    setStatus("active");
    // Server remains the authority: a revoked token ends the session through onAuthLost.
    api.session().catch(() => {});
    return true;
  }, [api, endSession]);

  const confirmSensitive = useCallback(
    async (reason: string) => {
      if (biometric !== "available") return "unavailable" as const;
      return (await confirmWithBiometrics(reason)) ? ("confirmed" as const) : ("cancelled" as const);
    },
    [biometric],
  );

  const setLanguage = useCallback((_next: Language) => { /* English only */ }, []);

  const selectWorkspace = useCallback((id: string) => {
    setWorkspaceId(id);
    void prefs.set(KEY_WORKSPACE, id);
  }, []);

  const workspace = useMemo(
    () => workspaces?.find((w) => w.workspace.id === workspaceId) ?? null,
    [workspaces, workspaceId],
  );

  const value = useMemo<TriContextValue>(
    () => ({
      status, env: TRI_ENV, demo: DEMO, baseUrl, userId: session?.userId ?? null, expiresAtMs: session?.expiresAtMs ?? null,
      notice, reachable, api, language, setLanguage, biometric, workspaces, workspacesError,
      reloadWorkspaces: () => setWorkspacesTick((n) => n + 1), workspace, selectWorkspace,
      scope: `${session?.userId ?? "anon"}@${baseUrl ?? ""}`, checkBaseUrl, signIn, signOut, unlock, confirmSensitive,
    }),
    [status, baseUrl, session, notice, reachable, api, language, setLanguage, biometric, workspaces, workspacesError,
      workspace, selectWorkspace, checkBaseUrl, signIn, signOut, unlock, confirmSensitive],
  );

  return <TriContext.Provider value={value}>{children}</TriContext.Provider>;
}

export function useTri(): TriContextValue {
  const value = useContext(TriContext);
  if (!value) throw new Error("useTri must be used inside TriProvider");
  return value;
}
