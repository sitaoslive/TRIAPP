import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { lastRecordedControl } from "./approvals";
import { createLinkHold, resolveLink } from "./deepLinks";
import { addHeld, canAutoRetry, ensureIdempotencyKey, heldCounts, holdAfterFailure, holdBeforeSending, MAX_HELD, newIdempotencyKey, parseOutbox } from "./outbox";
import { freshSignals, type Readings, watch, watchMood } from "./proactive";
import { alertDecision, DEFAULT_ALERTS, inQuietHours, parseAlertSettings, stepHour } from "./quietHours";

describe("quiet hours", () => {
  test("alerts are off until the owner turns them on, and unreadable settings never turn them on", () => {
    expect(DEFAULT_ALERTS.enabled).toBe(false);
    expect(parseAlertSettings(null).enabled).toBe(false);
    expect(parseAlertSettings("{broken").enabled).toBe(false);
    expect(parseAlertSettings('{"enabled":"yes","quietStart":99}')).toEqual(DEFAULT_ALERTS);
    expect(parseAlertSettings('{"enabled":true,"quietStart":22,"quietEnd":7}')).toEqual({ enabled: true, quietStart: 22, quietEnd: 7, speakBriefing: false, speakUp: true, callScreen: true, voiceId: null, voicePace: "natural", voiceTone: "natural" });
  });
  test("the default quiet window is the server's: 20:00 to 06:00", () => {
    expect([DEFAULT_ALERTS.quietStart, DEFAULT_ALERTS.quietEnd]).toEqual([20, 6]);
    expect(inQuietHours(19, 20, 6)).toBe(false);
    expect(inQuietHours(20, 20, 6)).toBe(true);
    expect(inQuietHours(2, 20, 6)).toBe(true);
    expect(inQuietHours(6, 20, 6)).toBe(false);
    expect(inQuietHours(13, 12, 14)).toBe(true);
    expect(inQuietHours(3, 9, 9)).toBe(false);
  });
  test("only urgent things break through quiet hours; routine notes never light the phone up", () => {
    const on = { ...DEFAULT_ALERTS, enabled: true };
    expect(alertDecision("critical", 23, on)).toBe("notify");
    expect(alertDecision("high", 23, on)).toBe("wait_quiet");
    expect(alertDecision("high", 10, on)).toBe("notify");
    expect(alertDecision("normal", 10, on)).toBe("in_app_only");
    expect(alertDecision("critical", 10, DEFAULT_ALERTS)).toBe("off");
  });
  test("hours wrap around the clock", () => {
    expect(stepHour(23, 1)).toBe(0);
    expect(stepHour(0, -1)).toBe(23);
  });
});

describe("links into the app", () => {
  test("only screens the app has can be opened", () => {
    expect(resolveLink("/approvals")).toBe("/approvals");
    expect(resolveLink("tri://approvals")).toBe("/approvals");
    expect(resolveLink("tri:///mission/m-1?x=1#y")).toBe("/mission/m-1");
    expect(resolveLink("https://example.com/business/biz-press/")).toBe("/business/biz-press");
    expect(resolveLink("/(tabs)/apex")).toBe("/apex");
    expect(resolveLink("")).toBeNull();
    expect(resolveLink("/sign-in")).toBeNull();
    expect(resolveLink("/admin")).toBeNull();
    expect(resolveLink("/mission/../approvals")).toBeNull();
    expect(resolveLink("/mission/a%2Fb")).toBeNull();
    expect(resolveLink("/business/")).toBeNull();
  });
  test("a link that arrives while locked opens nothing, and is released once after unlock", () => {
    const hold = createLinkHold();
    expect(hold.arrive("tri://approvals")).toBe("/");
    expect(hold.take()).toBeNull();
    hold.setOpen(true);
    expect(hold.take()).toBe("/approvals");
    expect(hold.take()).toBeNull();
    expect(hold.arrive("/finance")).toBe("/finance");
  });
  test("an unknown link is dropped, even after unlock", () => {
    const hold = createLinkHold();
    expect(hold.arrive("tri://wire-money")).toBe("/");
    hold.setOpen(true);
    expect(hold.take()).toBeNull();
  });
});

describe("messages held on the phone", () => {
  test("with no connection a message is kept, not sent", () => {
    expect(holdBeforeSending(false)).toBe(true);
    expect(holdBeforeSending(true)).toBe(false);
    expect(holdBeforeSending(null)).toBe(false);
  });
  test("a lost answer is marked uncertain; an answer from the server is never kept for resending", () => {
    expect(holdAfterFailure("offline")).toBe("uncertain");
    expect(holdAfterFailure("timeout")).toBe("uncertain");
    for (const kind of ["validation", "unauthorized", "policy_blocked", "approval_required", "server", "cancelled", "demo"]) expect(holdAfterFailure(kind)).toBeNull();
  });
  test("the list is bounded, survives storage, and ignores anything unreadable", () => {
    let list = parseOutbox(null);
    for (let i = 0; i < MAX_HELD + 5; i++) list = addHeld(list, { id: `m${i}`, workspaceId: "w", text: "hola", viaVoice: false, createdAt: i, state: i % 2 ? "held" : "uncertain" });
    expect(list.length).toBe(MAX_HELD);
    expect(parseOutbox(JSON.stringify(list))).toEqual(list);
    expect(parseOutbox('[{"id":"x","text":"","workspaceId":"w","state":"held"},{"id":"y","text":"a","workspaceId":"w","state":"sent"}]')).toEqual([]);
    expect(parseOutbox("nope")).toEqual([]);
    const c = heldCounts(list, "w");
    expect(c.held + c.uncertain).toBe(MAX_HELD);
    expect(heldCounts(list, "other")).toEqual({ held: 0, uncertain: 0 });
  });
});

describe("held messages and idempotency keys (BT-14)", () => {
  const held = { id: "m1", workspaceId: "w", text: "pausa todo", viaVoice: false, createdAt: 1, state: "uncertain" as const };

  test("a message without a key cannot be resent automatically; with one it can, because the server dedups", () => {
    expect(canAutoRetry(held)).toBe(false);
    const keyed = ensureIdempotencyKey(held);
    expect(keyed.idempotencyKey).toBeDefined();
    expect(canAutoRetry(keyed)).toBe(true);
    // Ensuring again keeps the same key: a resend must present the first attempt's key, not a new one.
    expect(ensureIdempotencyKey(keyed)).toBe(keyed);
    expect(ensureIdempotencyKey(keyed).idempotencyKey).toBe(keyed.idempotencyKey);
  });

  test("minted keys fit the server's 8..200 character rule and differ per message", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a.length).toBeLessThanOrEqual(200);
    expect(a).not.toBe(b);
  });

  test("the key survives storage, so a held message resent after a restart still dedups", () => {
    const keyed = ensureIdempotencyKey(held);
    const restored = parseOutbox(JSON.stringify([keyed]));
    expect(restored).toEqual([keyed]);
    expect(canAutoRetry(restored[0]!)).toBe(true);
  });

  test("an unusable stored key is dropped, never resent as if it deduped", () => {
    for (const bad of ["short", 42, null]) {
      const restored = parseOutbox(JSON.stringify([{ ...held, idempotencyKey: bad }]));
      expect(restored[0]!.idempotencyKey).toBeUndefined();
      expect(canAutoRetry(restored[0]!)).toBe(false);
      // A fresh key can still be minted for the next attempt.
      expect(canAutoRetry(ensureIdempotencyKey(restored[0]!))).toBe(true);
    }
  });
});

describe("pause read-back from the audit log", () => {
  test("the newest pause or resume entry is the last recorded state; other entries are ignored", () => {
    const logs = [
      { action: "emergency_control.halted", createdAt: "2026-12-22T10:00:00Z", actorId: "o" },
      { action: "approval.requested", createdAt: "2026-12-22T12:00:00Z", actorId: "a" },
      { action: "emergency_control.resumed", createdAt: "2026-12-22T11:00:00Z", actorId: "o" },
    ];
    expect(lastRecordedControl(logs)).toEqual({ halted: false, at: "2026-12-22T11:00:00Z", actorId: "o" });
    expect(lastRecordedControl(logs.slice(0, 2))?.halted).toBe(true);
    expect(lastRecordedControl([])).toBeNull();
    expect(lastRecordedControl(null)).toBeNull();
  });
});

describe("what APEX notices", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const quiet: Readings = { nowMs: now, reachable: true, approvals: [], alerts: [], control: null, held: 0, uncertain: 0 };
  test("nothing reported means nothing raised", () => {
    expect(watch(quiet)).toEqual([]);
    expect(watchMood([], true)).toBe("idle");
  });
  test("an unknown reading raises nothing: missing data is not a problem invented", () => {
    expect(watch({ ...quiet, reachable: null, approvals: null, alerts: null })).toEqual([]);
  });
  test("urgent things come first, and each names where it came from", () => {
    const found = watch({
      ...quiet, reachable: false, held: 2, control: { halted: true, at: "2026-12-22T11:00:00Z" },
      approvals: [
        { id: "a1", summary: "Buy ads", status: "pending", expiresAt: "2026-12-22T12:30:00Z" },
        { id: "a2", summary: "Send mail", status: "pending", expiresAt: "2026-12-24T12:00:00Z" },
        { id: "a3", summary: "Old", status: "approved" },
      ],
      alerts: [{ severity: "warning", kind: "finance", message: "Budget at 80%" }, { severity: "info", kind: "x", message: "fyi" }],
    });
    expect(found.map((s) => s.level)).toEqual(["critical", "critical", "high", "high", "normal", "normal"]);
    expect(found[2]).toMatchObject({ id: "expiring:a1", params: { n: 30 }, detail: "Buy ads", route: "/approvals" });
    expect(found[3]).toMatchObject({ title: "1 decision is waiting for you" });
    expect(found.find((s) => s.raw)).toMatchObject({ title: "Budget at 80%", route: "/finance", source: "APEX briefing" });
    expect(found.every((s) => s.source.length > 0 && s.route.startsWith("/"))).toBe(true);
    expect(watchMood(found, false)).toBe("offline");
    expect(watchMood(found.filter((s) => s.level !== "critical"), true)).toBe("awaiting_approval");
  });
  test("the first check raises no alert; later only what is new does", () => {
    const first = watch({ ...quiet, approvals: [{ id: "a1", summary: "x", status: "pending" }] });
    expect(freshSignals(first, null)).toEqual([]);
    const seen = new Set(first.map((s) => s.id));
    expect(freshSignals(first, seen)).toEqual([]);
    const second = watch({ ...quiet, approvals: [{ id: "a1", summary: "x", status: "pending" }, { id: "a2", summary: "y", status: "pending" }] });
    expect(freshSignals(second, seen).length).toBe(1);
  });
});

describe("screen reader and large text", () => {
  const root = join(import.meta.dir, "..", "..");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx$/.test(name) ? [path] : [];
  });
  const sources = [...files(join(root, "app")), ...files(join(root, "components", "tri"))];

  /** The text of each opening tag, braces balanced so an arrow inside a prop does not end it early. */
  const openingTags = (code: string, tag: string): string[] => {
    const found: string[] = [];
    let at = code.indexOf(`<${tag}`);
    while (at !== -1) {
      let depth = 0;
      let end = at;
      for (; end < code.length; end++) {
        const ch = code[end];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (ch === ">" && depth === 0) break;
      }
      const text = code.slice(at, end);
      if (/^<\w+[\s/]/.test(`${text} `) && text.slice(1, tag.length + 1) === tag && !/^\w/.test(text.slice(tag.length + 1))) found.push(text);
      at = code.indexOf(`<${tag}`, end);
    }
    return found;
  };

  test("everything that can be pressed says what kind of control it is", () => {
    const missing: string[] = [];
    for (const file of sources) {
      for (const tag of openingTags(readFileSync(file, "utf8"), "Pressable")) {
        if (!/accessibilityRole=/.test(tag)) missing.push(`${file.slice(root.length + 1)}: ${tag.slice(0, 80).replace(/\s+/g, " ")}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test("every text field has a spoken name", () => {
    const missing: string[] = [];
    for (const file of sources) {
      for (const tag of openingTags(readFileSync(file, "utf8"), "TextInput")) {
        if (!/accessibilityLabel=/.test(tag)) missing.push(file.slice(root.length + 1));
      }
    }
    expect(missing).toEqual([]);
  });

  test("text is never locked to one size", () => {
    const locked = sources.filter((file) => /allowFontScaling=\{false\}/.test(readFileSync(file, "utf8")));
    expect(locked.map((f) => f.slice(root.length + 1))).toEqual([]);
  });

  test("the app turns with the phone and runs full size on a tablet", () => {
    const config = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
    expect(config.orientation).toBe("default");
    expect(config.ios.supportsTablet).toBe(true);
    expect(config.ios.requireFullScreen).toBeUndefined();
  });
});
