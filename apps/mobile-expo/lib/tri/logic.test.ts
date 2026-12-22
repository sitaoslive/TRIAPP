import { describe, expect, test } from "bun:test";

import { validateBaseUrl } from "./baseUrl";
import { parseEventStream } from "./events";
import { money } from "./format";
import { recordDetail, recordStatus, recordTitle } from "./records";
import { shouldLock, shouldRefresh } from "./session";
import { slugFromName } from "./slug";

describe("server address guard", () => {
  test("only an https public host may receive the session token", () => {
    expect(validateBaseUrl("https://api.example.com/", "production")).toEqual({ ok: true, url: "https://api.example.com" });
    expect(validateBaseUrl("http://api.example.com", "production").ok).toBe(false);
    expect(validateBaseUrl("https://192.168.1.10", "production").ok).toBe(false);
    expect(validateBaseUrl("https://user:pw@api.example.com", "production").ok).toBe(false);
  });
  test("a local address is accepted in the sandbox build only", () => {
    expect(validateBaseUrl("http://127.0.0.1:3901", "sandbox").ok).toBe(true);
    expect(validateBaseUrl("http://127.0.0.1:3901", "production").ok).toBe(false);
  });
});

describe("money", () => {
  test("missing figures read UNKNOWN, never zero", () => {
    expect(money(null)).toBe("UNKNOWN");
    expect(money(undefined)).toBe("UNKNOWN");
    expect(money(0)).toBe("$0.00");
    expect(money(123456)).toBe("$1,234.56");
    expect(money(-40)).toBe("−$0.40");
  });
});

describe("session", () => {
  test("locks after a minute in the background", () => {
    expect(shouldLock(1_000, 1_000 + 59_000)).toBe(false);
    expect(shouldLock(1_000, 1_000 + 60_000)).toBe(true);
    expect(shouldLock(null, 999_999)).toBe(false);
  });
  test("renews shortly before the session runs out, not after", () => {
    const session = { token: "t", userId: "u", expiresAtMs: 900_000 };
    expect(shouldRefresh(session, 0)).toBe(false);
    expect(shouldRefresh(session, 800_000)).toBe(true);
    expect(shouldRefresh(session, 900_000)).toBe(false);
  });
});

describe("event log", () => {
  const stream = [
    "id: approval.requested:1",
    "event: approval.requested",
    'data: {"eventId":"approval.requested:1","eventType":"approval.requested","occurredAt":"2026-12-22T15:30:46.124Z","payload":{"actionType":"cinema.media_job"}}',
    "",
    "event: broken",
    "data: {not json",
    "",
    "event: heartbeat",
    'data: {"streamedCount":1}',
    "",
  ].join("\n");
  test("lists real events and leaves out the stream marker and unreadable blocks", () => {
    const events = parseEventStream(stream);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      id: "approval.requested:1", eventType: "approval.requested", occurredAt: "2026-12-22T15:30:46.124Z",
      payload: { actionType: "cinema.media_job" },
    });
  });
  test("an empty answer lists nothing", () => {
    expect(parseEventStream("")).toEqual([]);
  });
});

describe("server records", () => {
  test("are listed under their own words, never invented ones", () => {
    const record = { id: "x1", title: "Spring offer", description: "Bundle for new clients", status: "draft" };
    expect(recordTitle(record, 0)).toBe("Spring offer");
    expect(recordDetail(record, "Spring offer")).toBe("Bundle for new clients");
    expect(recordStatus(record)).toBe("draft");
    expect(recordTitle({ amount: 4 }, 2)).toBe("Record 3");
    expect(recordStatus({ amount: 4 })).toBeNull();
  });
});

describe("workspace address name", () => {
  test("comes from the name in the form the server accepts", () => {
    expect(slugFromName("  Trinity Studio  ")).toBe("trinity-studio");
    expect(slugFromName("Diseño & Música")).toBe("diseno-musica");
    expect(slugFromName("!!")).toBe("");
  });
});
