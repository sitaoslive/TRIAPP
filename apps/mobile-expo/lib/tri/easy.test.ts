import { describe, expect, test } from "bun:test";

import { approvalContext } from "./approvals";
import { blockers, goalPath } from "./goal";
import { lessonCounts, openLessons, readAdjustment } from "./learning";
import type { Signal } from "./proactive";
import { MAX_PROPOSALS, proposals } from "./proposals";
import { DEFAULT_ALERTS, expiryReminders, interruptDecision, REMIND_BEFORE_MS } from "./quietHours";
import { sellingSummary, sellingView } from "./selling";
import { hello, openingLine, speakable, spokenLine } from "./voice";
import { pickVoice, rankVoices, sayInParts, voiceLabel, voiceTuning } from "./voicePick";

const lesson = (id: string, status: string, proposedAction = "x") => ({ id, sourceDomain: "content", outcome: "success", status, observation: "o", lessonLearned: `lesson ${id}`, proposedAction, evidenceRef: "e", createdAt: "2026-12-22T10:00:00Z" });
const signal = (id: string, level: Signal["level"], title: string): Signal => ({ id, level, title, raw: true, route: "/approvals", source: "Approvals" });

describe("APEX speaks up", () => {
  test("it speaks and takes over the screen by default, and each can be turned off on its own", () => {
    expect(interruptDecision("high", 10, DEFAULT_ALERTS)).toEqual({ speak: true, call: true });
    expect(interruptDecision("high", 10, { ...DEFAULT_ALERTS, speakUp: false })).toEqual({ speak: false, call: true });
    expect(interruptDecision("critical", 10, { ...DEFAULT_ALERTS, callScreen: false })).toEqual({ speak: true, call: false });
  });
  test("a note never interrupts, and during quiet hours only what is urgent does", () => {
    expect(interruptDecision("normal", 10, DEFAULT_ALERTS)).toEqual({ speak: false, call: false });
    expect(interruptDecision("high", 23, DEFAULT_ALERTS)).toEqual({ speak: false, call: false });
    expect(interruptDecision("critical", 23, DEFAULT_ALERTS)).toEqual({ speak: true, call: true });
  });
  test("what it says is the signal's own words, made easy to say, with how many more there are", () => {
    expect(spokenLine(signal("a", "high", "A decision expires in 20 min"), 0)).toBe("It's APEX. When you have a moment, I need you for something. A decision expires in 20 minutes. It's on your screen whenever you're ready.");
    expect(spokenLine(signal("a", "critical", "This workspace is paused."), 2)).toBe("It's APEX. Sorry to cut in, but this can't wait. This workspace is paused. There are 2 more things after that. It's on your screen now.");
  });
  test("on opening it greets by the hour, counts only what needs the owner, and says so when nothing does", () => {
    expect(openingLine([signal("n", "normal", "1 trading halt is in force")], null, 9)).toBe("Good morning, it's APEX. All quiet. Nothing needs you right now. I'll keep watching, and I'll tell you if that changes.");
    expect(openingLine([signal("a", "high", "2 decisions are waiting for you"), signal("b", "critical", "x")], null, 15)).toBe("Good afternoon, it's APEX. 2 things need you today. To start with, 2 decisions are waiting for you. I'm here when you're ready.");
    expect(hello(20)).toBe("Good evening, it's APEX.");
  });
  test("screen text is said in full words and figures are never changed", () => {
    expect(speakable("Readiness of payment: BLOCKED → VERIFIED · Wealth centre")).toBe("Readiness of payment: BLOCKED to VERIFIED, Wealth centre");
    expect(speakable("Expires in 1 min, costs USD 500,000")).toBe("Expires in 1 minute, costs 500,000 dollars");
  });
  test("pace and tone move the voice a little, never to a cartoon", () => {
    expect(voiceTuning("natural", "natural")).toEqual({ rate: 0.95, pitch: 0.98 });
    for (const pace of ["slow", "natural", "fast"] as const) for (const tone of ["low", "natural", "bright"] as const) {
      const t = voiceTuning(pace, tone);
      expect(t.rate).toBeGreaterThanOrEqual(0.8); expect(t.rate).toBeLessThanOrEqual(1.1);
      expect(t.pitch).toBeGreaterThanOrEqual(0.88); expect(t.pitch).toBeLessThanOrEqual(1.08);
    }
  });
});

describe("reminders before a decision runs out", () => {
  const now = Date.parse("2026-12-22T10:00:00Z");
  const on = { ...DEFAULT_ALERTS, enabled: true };
  const noon = () => 12;
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  test("none while alerts are off", () => {
    expect(expiryReminders([{ id: "a", status: "pending", expiresAt: at(120) }], now, DEFAULT_ALERTS, noon)).toEqual([]);
  });
  test("half an hour before each waiting decision runs out, soonest first", () => {
    const list = expiryReminders([{ id: "late", status: "pending", expiresAt: at(300) }, { id: "soon", status: "pending", expiresAt: at(90) }], now, on, noon);
    expect(list.map((r) => r.id)).toEqual(["soon", "late"]);
    expect(list[0]!.atMs).toBe(now + 90 * 60_000 - REMIND_BEFORE_MS);
  });
  test("nothing for a decided request, one without an expiry, a moment already passed, or quiet hours", () => {
    const list = [{ id: "done", status: "approved", expiresAt: at(120) }, { id: "open", status: "pending", expiresAt: null }, { id: "past", status: "pending", expiresAt: at(20) }];
    expect(expiryReminders(list, now, on, noon)).toEqual([]);
    expect(expiryReminders([{ id: "a", status: "pending", expiresAt: at(120) }], now, on, () => 22)).toEqual([]);
  });
});

describe("what APEX proposes", () => {
  const next = { id: "m1", label: "First verified profitable sale", targetMonthlyProfitCents: 1, currentVerifiedProfitCents: 0, remainingGapCents: 1, achieved: false, aspirationalOnly: false, nextRecommendedAction: "Connect a checkout" };
  test("only what the server said: its priorities in rank order, then its next step, then lessons not yet in use", () => {
    const list = proposals({
      priorities: [{ rank: 2, kind: "revenue", title: "Second" }, { rank: 1, kind: "governance", title: "First", rationale: "why" }],
      next, blocker: null, lessons: [lesson("a", "applied"), lesson("b", "recorded")],
    });
    expect(list.map((p) => p.source)).toEqual(["APEX briefing", "APEX briefing", "Wealth centre", "What APEX learned"]);
    expect(list[0]).toMatchObject({ title: "First", raw: true, detail: "why", route: "/approvals" });
    expect(list[2]).toMatchObject({ title: "Connect a checkout", route: "/wealth" });
  });
  test("nothing is proposed when the server said nothing, the same thing is not proposed twice, and the list is capped", () => {
    expect(proposals({ priorities: null, next: null, blocker: null, lessons: null })).toEqual([]);
    expect(proposals({ priorities: [{ rank: 1, kind: "x", title: "Connect a checkout" }], next, blocker: null, lessons: null })).toHaveLength(1);
    const many = Array.from({ length: 9 }, (_, i) => lesson(`l${i}`, "recorded", `change ${i}`));
    expect(proposals({ priorities: null, next: null, blocker: null, lessons: many })).toHaveLength(MAX_PROPOSALS);
  });
});

describe("what TRIAPP learned", () => {
  test("a proposed change is put in plain words, and anything else is shown as written", () => {
    expect(readAdjustment(JSON.stringify({ kind: "price_floor_cents", value: "1900", scope: "templates" }))).toEqual({ title: "Never price {scope} below {amount}", params: { scope: "templates", cents: 1900 } });
    expect(readAdjustment(JSON.stringify({ kind: "prompt_hint", value: "Be brief", scope: "" })).params).toEqual({ scope: "everything", value: "Be brief" });
    expect(readAdjustment(JSON.stringify({ kind: "price_floor_cents", value: "cheap" })).params).toEqual({ text: '{"kind":"price_floor_cents","value":"cheap"}' });
    expect(readAdjustment("Review titles weekly").params).toEqual({ text: "Review titles weekly" });
  });
  test("lessons are counted by state, and an unread list is unknown rather than zero", () => {
    expect(lessonCounts(null)).toBeNull();
    const list = [lesson("a", "applied"), lesson("b", "recorded"), lesson("c", "skill_proposed"), lesson("d", "rejected_policy")];
    expect(lessonCounts(list)).toEqual({ total: 4, applied: 1, open: 2, refused: 1 });
    expect(openLessons(list).map((l) => l.id)).toEqual(["b", "c"]);
  });
});

describe("what we sell", () => {
  const none = { offers: null, products: null, bundles: null, packages: null, businesses: null, marketplaces: null };
  test("each thing takes its state from the server's own record, strongest first", () => {
    const view = sellingView({
      ...none,
      offers: [{ id: "o1", name: "Audit", category: "service", activePriceCents: 4900, turnaroundDays: 3, deliverables: ["A report"], active: true }, { id: "o2", name: "Old", category: "service", activePriceCents: 100, turnaroundDays: 0, deliverables: [], active: false }],
      products: [{ id: "p1", businessId: "b1", name: "Planner", description: "", status: "publish_ready", basePriceMinor: 900, currency: "USD", isSample: true, variants: [{ name: "A4" }], files: [{ role: "preview", isPreview: true }, { role: "deliverable", isPreview: false }] }],
      packages: [{ projectId: "k1", metadata: { title: "Book", subtitle: "", listPriceMinor: 1299, currency: "USD" }, specs: { pageCount: 120 }, preflight: { passed: false } }],
      businesses: [{ id: "b1", name: "Trinity Press" }],
    });
    expect(view.items.map((i) => [i.name, i.state])).toEqual([["Audit", "active"], ["Planner", "ready"], ["Book", "blocked"], ["Old", "off"]]);
    expect(view.items[1]).toMatchObject({ sample: true, business: { id: "b1", name: "Trinity Press" }, includes: ["1 file to download", "1 preview file", "Version: A4"] });
    expect(view.missing).toEqual(["Places to sell"]);
  });
  test("the summary counts the items, and says nothing when no list arrived", () => {
    expect(sellingSummary(sellingView(none))).toBeNull();
    expect(sellingSummary(sellingView({ ...none, offers: [] }))).toEqual({ title: "TRIAPP lists nothing to sell yet.", params: {} });
    const view = sellingView({
      ...none, offers: [{ id: "o1", name: "Audit", category: "s", activePriceCents: 1, turnaroundDays: 0, deliverables: [], active: true }],
      marketplaces: [{ definition: { id: "m", displayName: "Etsy", manualOnly: false }, connection: null, apiConnected: false }],
    });
    expect(sellingSummary(view)!.params).toEqual({ total: 1, on: 1, ready: 0, rest: 0, connected: 0, places: 1 });
  });
});

describe("what is in the way, in an order that explains itself", () => {
  const gate = { approvedForProduction: false, blockingReasons: ["2 journeys failed", "No backup"] };
  test("every blocked area, then every release reason, then every unchecked area, then the recommended step", () => {
    const list = blockers({ milestones: null, readiness: { productReadiness: "UNVERIFIED", paymentReadiness: "BLOCKED" }, gate }, null);
    expect(list.map((b) => b.source)).toEqual(["Commercial readiness", "Release gate", "Release gate", "Commercial readiness"]);
    expect(list.every((b) => b.why.length > 0)).toBe(true);
  });
  test("the first is the blocker and the rest are listed after it", () => {
    const path = goalPath({ milestones: null, readiness: { paymentReadiness: "BLOCKED" }, gate });
    expect(path.blocker).toMatchObject({ params: { area: "payment" } });
    expect(path.others.map((b) => b.title)).toEqual(["2 journeys failed", "No backup"]);
  });
});

describe("where to look before deciding", () => {
  test("a request points at the screen its action is about, and at nothing when the action is unknown", () => {
    expect(approvalContext("kdp.publish_package")).toEqual({ route: "/products", label: "See the book" });
    expect(approvalContext("marketplace.listing.create")?.route).toBe("/selling");
    expect(approvalContext("outreach.send")?.route).toBe("/growth");
    expect(approvalContext("something.else")).toBeNull();
  });
});

describe("the voice APEX speaks with", () => {
  const v = (identifier: string, name: string, language = "en-US", quality = "Default") => ({ identifier, name, language, quality });
  const phone = [v("a", "Fred"), v("b", "Samantha"), v("c", "Samantha (Enhanced)", "en-US", "Enhanced"), v("d", "Mónica", "es-ES", "Enhanced"), v("e", "Microsoft Aria Online (Natural) - English (United States)")];
  test("the most natural English voice comes first, and flat or foreign voices are not offered", () => {
    expect(rankVoices(phone).map((x) => x.identifier)).toEqual(["c", "e", "b"]);
  });
  test("the owner's choice is used while the phone still has it, otherwise the most natural one", () => {
    expect(pickVoice(phone, "b")?.identifier).toBe("b");
    expect(pickVoice(phone, "gone")?.identifier).toBe("c");
    expect(pickVoice([v("a", "Fred")], null)).toBeNull();
  });
  test("names are shown without the engine's clutter, and speech is said one sentence at a time", () => {
    expect(voiceLabel(phone[4]!)).toBe("Aria");
    expect(voiceLabel(phone[2]!)).toBe("Samantha");
    expect(sayInParts("Hi, it's APEX. All quiet! Next?")).toEqual(["Hi, it's APEX.", "All quiet!", "Next?"]);
  });
});
