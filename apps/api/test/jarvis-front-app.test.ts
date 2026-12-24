import { describe, expect, it } from "vitest";
import {
  advisoryReply, frontAppPayload, intakePushSubscription, jarvisScore,
} from "../src/modules/jarvis/front-app.js";
import { JARVIS_PWA_HTML, JARVIS_SERVICE_WORKER } from "../src/http/jarvis-pwa.js";

describe("Jarvis front-app v2", () => {
  it("advisory is conversational, honest $0, never executes side effects", () => {
    const money = advisoryReply("how is money?");
    expect(money.summary).toContain("$0.00");
    expect(money.liveClaudeBridge).toBe(false);
    const side = advisoryReply("publish the batch and spend $50");
    expect(side.intent).toBe("approval_required");
    expect(side.summary).toContain("exact one-tap approval");
    expect(advisoryReply("show me the work").intent).toBe("show_me");
    expect(advisoryReply("what is blocked?").summary).toContain("agency Automation");
    expect(advisoryReply("hello").suggestions.length).toBeGreaterThan(2);
  });

  it("front-app payload: work feed evidence, proactive cards, honest money", () => {
    const fa = frontAppPayload("morning");
    expect(fa.money.verifiedRevenueUsd).toBe(0);
    expect(fa.workFeed.find((w) => w.id === "store")?.status).toBe("live");
    expect(fa.workFeed.find((w) => w.id === "automation")?.status).toBe("blocked");
    expect(fa.workFeed.every((w) => w.evidence.length > 0)).toBe(true);
    expect(fa.proactiveCards[0]?.priority).toBe("critical");
    expect(fa.push.senderCommissioned).toBe(false);
    expect(fa.productionGo).toBe(false);
  });

  it("push intake validates https + keys, stores hash only, sender off", () => {
    const ok = intakePushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
      keys: { p256dh: "x".repeat(40), auth: "y".repeat(16) },
    });
    expect(ok.status).toBe("registered_hash_only");
    expect(ok.senderCommissioned).toBe(false);
    expect(ok.endpointHash).toHaveLength(64);
    expect(() => intakePushSubscription({ endpoint: "http://x.test/a",
      keys: { p256dh: "x".repeat(40), auth: "y".repeat(16) } })).toThrow(/https/);
    expect(() => intakePushSubscription({ endpoint: "https://x.test/a", keys: {} }))
      .toThrow(/p256dh/);
  });

  it("score is spec 100, proven below spec, gaps named", () => {
    const s = jarvisScore();
    expect(s.spec).toBe(100);
    expect(s.proven).toBeLessThan(100);
    expect(s.proven).toBeGreaterThan(58);
    expect(s.lines.find((l) => l.area === "push_alerts")?.state).toContain("vapid");
  });

  it("PWA v2 wires Show-me, voice, push, offline, advisory routes", () => {
    for (const marker of ["Show me", "/v1/jarvis/front-app", "/v1/jarvis/advisory",
      "/v1/jarvis/push-subscription", "SpeechRecognition", "speechSynthesis",
      "PushManager", "offlineBar", "prefers-reduced-motion", "aria-live",
      "proactiveCards", "workFeed"]) {
      expect(JARVIS_PWA_HTML).toContain(marker);
    }
    expect(JARVIS_SERVICE_WORKER).toContain('addEventListener("push"');
    expect(JARVIS_SERVICE_WORKER).toContain("notificationclick");
    expect(JARVIS_PWA_HTML).not.toContain("localStorage");
  });
});
