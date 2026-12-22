/**
 * Acceptance matrix T-01 to T-18, the part that can be proven on the phone side without the TRIAPP server.
 * The real client (http.ts + api.ts) runs against a stand-in server written here. A pass means the app behaves
 * correctly when the server answers this way; it does not prove what the real server answers. docs/tri/ACCEPTANCE.md
 * records which tests are still blocked on the staging server or a physical phone.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { actionMap } from "./actionMap";
import { createApi } from "./api";
import { checkBeforeDeciding, readBackControl, sameRevision } from "./approvals";
import { failureFor } from "./conversation";
import { describeError, TriError } from "./errors";
import { createGate, keepsSavedCopy, reauthAllows } from "./guards";
import { createHttp } from "./http";
import { isExpired, parseStoredSession } from "./session";

const BASE = "https://staging.tri.example";
interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }
type Handler = (call: Call, n: number) => Response | Promise<Response>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refuse = (status: number, code: string) => json(status, { error: { code, message: "refused by the stand-in server", requestId: "stand-in-1" } });

function standIn(handler: Handler, token: string | null = "owner-token") {
  const calls: Call[] = [];
  const seen = { authLost: 0, reachable: [] as boolean[] };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const call: Call = {
      url: String(url), method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call, calls.length);
  }) as unknown as typeof fetch;
  const http = createHttp({
    baseUrl: () => BASE, token: () => token, fetchImpl, wait: async () => {},
    onAuthLost: () => { seen.authLost += 1; }, onReachability: (ok) => { seen.reachable.push(ok); },
  });
  return { api: createApi(http), calls, seen };
}

async function failure(run: () => Promise<unknown>): Promise<TriError> {
  try { await run(); } catch (error) { if (error instanceof TriError) return error; throw error; }
  throw new Error("expected the call to fail");
}

const down: Handler = () => { throw new TypeError("network down"); };

describe("T-01 sign-in", () => {
  test("wrong credentials: one request without a token, a plain refusal, and no session is ended", async () => {
    const s = standIn(() => refuse(401, "INVALID_CREDENTIALS"), null);
    const error = await failure(() => s.api.login("owner@example.test", "wrong"));
    expect(error.kind).toBe("unauthenticated");
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.url).toBe(`${BASE}/v1/auth/login`);
    expect(s.calls[0]!.headers.Authorization).toBeUndefined();
    expect(s.seen.authLost).toBe(0);
  });

  test("a session the server no longer accepts ends the session in the app", async () => {
    const s = standIn(() => refuse(401, "TOKEN_EXPIRED"));
    expect((await failure(() => s.api.workspaces())).kind).toBe("unauthenticated");
    expect(s.seen.authLost).toBe(1);
  });

  test("without a session nothing is sent at all", async () => {
    const s = standIn(() => json(200, {}), null);
    expect((await failure(() => s.api.workspaces())).kind).toBe("unauthenticated");
    expect(s.calls).toHaveLength(0);
  });

  test("a stored session that ran out or was altered is not restored", () => {
    const now = 1_000_000;
    expect(isExpired(parseStoredSession(JSON.stringify({ token: "t", userId: "u", expiresAtMs: now - 1 })), now)).toBe(true);
    expect(isExpired(parseStoredSession(JSON.stringify({ token: "t", userId: "u", expiresAtMs: now + 1 })), now)).toBe(false);
    expect(parseStoredSession('{"token":"t","userId":"u","expiresAtMs":"never"}')).toBeNull();
    expect(parseStoredSession("{broken")).toBeNull();
  });

  test("every call the app can make goes to the server set by the build, on its listed path, and nowhere else", async () => {
    const s = standIn(() => refuse(500, "STAND_IN"));
    const api = s.api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of Object.keys(api)) await api[name]!("ws-1", "pause", "reason").catch(() => {});
    expect(s.calls.length).toBeGreaterThanOrEqual(Object.keys(api).length);
    const listed = new Set(actionMap.map((a) => a.path.replace(/\{[^}]+\}|:[a-z]+/gi, "pause")));
    for (const call of s.calls) {
      expect(call.url.startsWith(`${BASE}/`)).toBe(true);
      const path = call.url.slice(BASE.length).split("?")[0]!;
      expect(listed.has(path) ? path : `not in the action map: ${path}`).toBe(path);
    }
  });
});

describe("T-02 workspace access", () => {
  test("a workspace the server refuses is reported as no access, not as a server fault", async () => {
    const s = standIn(() => refuse(403, "WORKSPACE_ACCESS_DENIED"));
    const error = await failure(() => s.api.revenueOverview("someone-elses-workspace"));
    expect(error.kind).toBe("unauthorized");
    expect(s.calls).toHaveLength(1);
  });

  test("a saved copy is removed when access is refused, the session ends or the record is gone", () => {
    expect(keepsSavedCopy("unauthorized")).toBe(false);
    expect(keepsSavedCopy("unauthenticated")).toBe(false);
    expect(keepsSavedCopy("not_found")).toBe(false);
  });
});

describe("T-05 approvals", () => {
  const shown = {
    id: "a1", status: "pending", actionType: "cinema.media_job", targetId: "job-7", summary: "Three launch images",
    estimatedCostCents: 1200, payloadHash: "sha256:aaaa", expiresAt: "2026-12-23T00:00:00Z",
  };
  const now = Date.parse("2026-12-22T12:00:00Z");

  test("a request that changed after the owner opened it is not sent", () => {
    expect(checkBeforeDeciding(shown, [{ ...shown }], now)).toBe("ok");
    expect(checkBeforeDeciding(shown, [{ ...shown, estimatedCostCents: 9900 }], now)).toBe("changed");
    expect(checkBeforeDeciding(shown, [{ ...shown, payloadHash: "sha256:bbbb" }], now)).toBe("changed");
    expect(checkBeforeDeciding(shown, [{ ...shown, targetId: "job-8" }], now)).toBe("changed");
    expect(checkBeforeDeciding(shown, [{ ...shown, summary: "Thirty launch images" }], now)).toBe("changed");
    expect(sameRevision(shown, { ...shown, actionType: "ads.spend" })).toBe(false);
  });

  test("a request that expired, was already decided or cannot be re-checked is not sent", () => {
    expect(checkBeforeDeciding(shown, [{ ...shown, expiresAt: "2026-12-22T11:00:00Z" }], now)).toBe("expired");
    expect(checkBeforeDeciding({ ...shown, expiresAt: "2026-12-22T11:00:00Z" }, [{ ...shown, expiresAt: "2026-12-22T11:00:00Z" }], now)).toBe("expired");
    expect(checkBeforeDeciding(shown, [{ ...shown, status: "approved" }], now)).toBe("gone");
    expect(checkBeforeDeciding(shown, [], now)).toBe("gone");
    expect(checkBeforeDeciding(shown, null, now)).toBe("unreachable");
  });

  test("approving needs proof of identity; a phone without a screen lock cannot approve on a real server", () => {
    expect(reauthAllows("confirmed", false)).toBe("go");
    expect(reauthAllows("cancelled", false)).toBe("stop");
    expect(reauthAllows("unavailable", false)).toBe("needs_lock");
    expect(reauthAllows("unavailable", true)).toBe("go");
    expect(reauthAllows("cancelled", true)).toBe("stop");
  });

  test("a decision is sent once, with exactly the request, the decision and the reason", async () => {
    const s = standIn(() => refuse(409, "APPROVAL_EXPIRED"));
    const error = await failure(() => s.api.decideApproval({ workspaceId: "ws-1", approvalId: "a1", decision: "approved", reason: "ok" }));
    expect(error.kind).toBe("policy_blocked");
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.method).toBe("POST");
    expect(s.calls[0]!.body).toEqual({ workspaceId: "ws-1", approvalId: "a1", decision: "approved", reason: "ok" });
  });
});

describe("T-06 pause and emergency", () => {
  test("a pause is sent once even when the server is struggling", async () => {
    const s = standIn(() => refuse(503, "UNAVAILABLE"));
    await failure(() => s.api.emergencyWorkspace("ws-1", true, "something is wrong"));
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.body).toEqual({ workspaceId: "ws-1", scopeType: "workspace", scopeId: "ws-1", halted: true, reason: "something is wrong" });
  });

  test("a pause counts as in force only when the server's answer says so", async () => {
    const s = standIn(() => json(200, { control: {
      scopeType: "workspace", scopeId: "ws-1", halted: true, reason: "r", updatedBy: "owner", updatedAt: "2026-12-22T12:00:00Z",
    } }));
    expect(readBackControl((await s.api.emergencyWorkspace("ws-1", true, "r")).control, true)).toBe("confirmed");
    expect(readBackControl({ halted: false }, true)).toBe("mismatch");
    expect(readBackControl({ id: "c1" }, true)).toBe("unknown");
    expect(readBackControl(null, false)).toBe("unknown");
  });
});

describe("T-07 offline and retry", () => {
  test("a read is tried twice under the same request id, and the app learns the server is unreachable", async () => {
    const s = standIn(down);
    const error = await failure(() => s.api.workspaces());
    expect(error.kind).toBe("offline");
    expect(s.calls).toHaveLength(2);
    expect(s.calls[0]!.headers["X-Request-Id"]).toBe(s.calls[1]!.headers["X-Request-Id"]!);
    expect(s.seen.reachable).toEqual([false, false]);
  });

  test("a read recovers when the second try gets through", async () => {
    const s = standIn((_call, n) => { if (n === 1) throw new TypeError("network down"); return json(200, { workspaces: [] }); });
    expect(await s.api.workspaces()).toEqual({ workspaces: [] });
  });

  test("anything that changes state is never sent a second time, and its outcome is reported as unknown", async () => {
    for (const run of [
      (api: ReturnType<typeof standIn>["api"]) => api.decideApproval({ workspaceId: "w", approvalId: "a", decision: "rejected", reason: "r" }),
      (api: ReturnType<typeof standIn>["api"]) => api.command("w", "pausa todo"),
      (api: ReturnType<typeof standIn>["api"]) => api.quantEmergency("w", "kill", "r"),
    ]) {
      const s = standIn(down);
      const error = await failure(() => run(s.api));
      expect(s.calls).toHaveLength(1);
      expect(failureFor(error.kind).uncertain).toBe(true);
    }
  });

  test("keyed actions send an Idempotency-Key header; a held key resends unchanged so the server dedups (BT-14)", async () => {
    const s = standIn(() => refuse(503, "UNAVAILABLE"));
    await failure(() => s.api.command("w", "pausa todo", { idempotencyKey: "tri-idem-held-12345678" }));
    await failure(() => s.api.command("w", "pausa todo", { idempotencyKey: "tri-idem-held-12345678" }));
    await failure(() => s.api.command("w", "otra cosa"));
    await failure(() => s.api.decideApproval({ workspaceId: "w", approvalId: "a", decision: "approved", reason: "r" }));
    await failure(() => s.api.emergencyWorkspace("w", true, "r"));
    await failure(() => s.api.createCalendarEvent({ workspaceId: "w", title: "t", startsAt: "2026-12-23T15:00:00Z" }));
    const keys = s.calls.map((c) => c.headers["Idempotency-Key"]);
    expect(keys[0]).toBe("tri-idem-held-12345678");
    expect(keys[1]).toBe(keys[0]); // same held key: the server replays, never runs twice
    for (const key of keys.slice(2)) {
      expect(typeof key).toBe("string");
      expect(key!.length).toBeGreaterThanOrEqual(8);
    }
    expect(new Set(keys.slice(2)).size).toBe(4); // fresh attempts mint fresh keys
    // The key travels in the header only; bodies stay exactly what the routes define.
    expect(s.calls[3]!.body).toEqual({ workspaceId: "w", approvalId: "a", decision: "approved", reason: "r" });
    expect(s.calls[5]!.body).toEqual({ workspaceId: "w", title: "t", startsAt: "2026-12-23T15:00:00Z" });
  });

  test("a saved copy stays (marked out of date) only for connection and server faults", () => {
    for (const kind of ["offline", "timeout", "server", "unavailable", "rate_limited"] as const) expect(keepsSavedCopy(kind)).toBe(true);
  });

  test("a double tap sends once", () => {
    const gate = createGate();
    expect(gate.enter()).toBe(true);
    expect(gate.enter()).toBe(false);
    gate.leave();
    expect(gate.enter()).toBe(true);
  });

  test("an answer in an unexpected shape is refused, never shown", async () => {
    const s = standIn(() => json(200, { approvals: [{ id: "a1", status: "done" }] }));
    expect((await failure(() => s.api.approvals("w", "pending"))).kind).toBe("schema");
  });
});

describe("T-17 security of the app's own code", () => {
  const root = join(import.meta.dir, "..", "..");
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx|js|json)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
  const sources = [...["app", "components", "lib", "plugins", "modules"].flatMap((d) => walk(join(root, d))), join(root, "app.json")]
    .map((path) => ({ path: path.slice(root.length + 1), code: readFileSync(path, "utf8") }));
  const hits = (pattern: RegExp, keep: (path: string) => boolean = () => true) =>
    sources.filter((s) => keep(s.path) && pattern.test(s.code)).map((s) => s.path);

  test("no key, token or private credential is written into the app", () => {
    expect(hits(/sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/)).toEqual([]);
    expect(hits(/(?:password|passwd|api[_-]?key|secret)\s*[:=]\s*["'][^"'\s]{6,}["']/i)).toEqual([]);
  });

  test("the only build settings read are the server address and the environment name", () => {
    const names = new Set(sources.flatMap((s) => [...s.code.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1]!)));
    for (const name of names) expect(["EXPO_PUBLIC_TRI_API_URL", "EXPO_PUBLIC_TRI_ENV", "EXPO_OS", "NODE_ENV"]).toContain(name);
  });

  test("screens never talk to the network themselves", () => {
    expect(hits(/\bfetch\(|XMLHttpRequest|new WebSocket/, (p) => p.startsWith("app/") || p.startsWith("components/tri/") || p.startsWith("lib/tri/"))).toEqual([]);
  });

  test("only the session goes into protected storage, and the password is never stored or logged", () => {
    expect(hits(/secureStorage\.set\(/)).toEqual(["lib/tri/TriProvider.tsx"]);
    expect(hits(/(?:prefs|secureStorage|AsyncStorage)\.set\w*\([^)]*password/i)).toEqual([]);
    expect(hits(/console\.\w+\([^)]*(?:token|password|session)/i)).toEqual([]);
  });

  test("the app cannot be backed up off the phone and keeps its test identity", () => {
    const config = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
    expect(config.android.allowBackup).toBe(false);
    expect(config.android.package).not.toBe("studio.trinityai.tri");
    expect(config.extra?.apiKey ?? null).toBeNull();
  });
});

describe("server errors", () => {
  const reply = (status: number, body: unknown) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

  test("an error envelope gives its code, public message and reference, and its own word on retrying", async () => {
    const { api } = standIn(reply(409, { error: { code: "EMERGENCY_HALT_ACTIVE", message: "Paid operations are halted", requestId: "req-77", retryable: false, details: { scope: "workspace" } } }));
    const error = await failure(() => api.approvals("ws-1", "pending"));
    expect([error.kind, error.code, error.message, error.requestId, error.retryable]).toEqual(["policy_blocked", "EMERGENCY_HALT_ACTIVE", "Paid operations are halted", "req-77", false]);
    expect(error.details).toEqual({ scope: "workspace" });
  });

  test("an error that is not the envelope shows nothing from its body", async () => {
    for (const body of ["<html>Traceback: secret stack</html>", { error: "boom at db.ts:41" }, { error: { code: "MADE_UP", message: "x", requestId: "r" } }, { error: { code: "INTERNAL_ERROR", message: "x" } }]) {
      const { api } = standIn(reply(500, body));
      const error = await failure(() => api.approvals("ws-1", "pending"));
      expect(error.code).toBeNull();
      expect(error.message).toBe("The server answered with an error it did not explain");
      expect(JSON.stringify(describeError(error))).not.toMatch(/Traceback|db\.ts|boom/);
    }
  });

  test("a network failure is reported as no connection, with nothing from the fault itself", async () => {
    const { api, seen } = standIn(down);
    const error = await failure(() => api.approvals("ws-1", "pending"));
    expect(error.kind).toBe("offline");
    expect(describeError(error).title).toBe("No connection to the TRI server");
    expect(seen.reachable).toContain(false);
  });

  test("a 401 with the envelope ends the session once", async () => {
    const { api, seen } = standIn(reply(401, { error: { code: "AUTHENTICATION_INVALID", message: "Session expired", requestId: "req-9" } }));
    const error = await failure(() => api.approvals("ws-1", "pending"));
    expect([error.kind, error.code, seen.authLost]).toEqual(["unauthenticated", "AUTHENTICATION_INVALID", 1]);
    expect(describeError(error).title).toBe("Your session has ended");
  });
});
