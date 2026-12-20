import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiFetch, clearOwnerSession, loadOwnerSession, saveOwnerSession,
  sessionSecondsRemaining, settlePanels,
} from "../src/lib/api-client";

afterEach(() => vi.restoreAllMocks());

describe("PHASE2 web session/UX (C-012/C-014/C-021/C-024)", () => {
  it("settlePanels keeps fulfilled panels and names failures", async () => {
    const { values, errors } = await settlePanels({
      ok: Promise.resolve(1),
      bad: Promise.reject(new Error("boom")),
    });
    expect(values.ok).toBe(1);
    expect(values.bad).toBeNull();
    expect(errors).toEqual(["bad: boom"]);
  });

  it("apiFetch times out with a named error instead of hanging silently", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })));
    await expect(apiFetch("https://api.example/v1/x", {}, 20)).rejects.toThrow(/timed out/);
  });

  it("expired stored session is cleared and reported", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    saveOwnerSession({ token: "t", expiresAtEpochMs: 1000, userId: "u" });
    expect(loadOwnerSession(2000)).toBeNull();
    expect(store.size).toBe(0);
    expect(sessionSecondsRemaining({ token: "t", expiresAtEpochMs: 61_000, userId: "u" }, 1000)).toBe(60);
    clearOwnerSession();
  });

  it("showroom sends photo only with consent and kiosk wipe clears session", () => {
    const studio = readFileSync(
      new URL("../src/components/DesignShowroomStudio.tsx", import.meta.url), "utf8");
    expect(studio).toContain("photoPreviewUrl && photoConsent");
    expect(studio).toContain("onPrivacyWipe?.()");
    expect(studio).toContain('aria-pressed={kioskMode}');
    expect(studio).toContain('aria-live="polite"');
    expect(studio).not.toContain("Analyze Room &amp; Auto-Fill");
    const page = readFileSync(
      new URL("../src/app/showroom/page.tsx", import.meta.url), "utf8");
    expect(page).not.toContain('placeholder="Session token');
    expect(page).toContain("loadOwnerSession()");
    expect(page).toContain("Log out");
  });

  it("owner console has global session bar, runOnce guard, allSettled panels", () => {
    const console_ = readFileSync(
      new URL("../src/components/OwnerConsole.tsx", import.meta.url), "utf8");
    expect(console_).toContain("Connect session");
    expect(console_).toContain("runOnce(");
    expect(console_).toContain("settlePanels({");
    expect(console_).not.toContain("Promise.all([");
    expect(console_).toContain('role="alert"');
  });
});
