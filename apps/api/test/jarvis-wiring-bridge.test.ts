import { beforeEach, describe, expect, it } from "vitest";
import { wiringStatus, WIRING_LINKS } from "../src/modules/jarvis/wiring-registry.js";
import {
  bridgeStatus, claimBridgeMessage, enqueueBridgeMessage, getBridgeMessage,
  pollBridgeQueue, resetBridgeQueueForTests, writeBackBridgeResult,
} from "../src/modules/jarvis/bridge-queue.js";
import { frontAppPayload } from "../src/modules/jarvis/front-app.js";

describe("wiring registry (Dani-approved patch, honest states)", () => {
  it("scores 0-100, revenue USD 0, production NO-GO, blockers named", () => {
    const w = wiringStatus();
    expect(w.score).toBeGreaterThan(0);
    expect(w.score).toBeLessThanOrEqual(100);
    expect(w.verifiedRevenueUsd).toBe(0);
    expect(w.production).toBe("NO-GO");
    expect(w.blockers).toContain("ghl-automation");
    expect(w.ownerGates).toContain("jarvis-pwa-api");
  });

  it("no link claims live_verified without evidence; bridge not overstated", () => {
    for (const l of WIRING_LINKS) {
      expect(l.evidence.length).toBeGreaterThan(10);
      expect(l.score).toBeGreaterThanOrEqual(0);
      expect(l.score).toBeLessThanOrEqual(100);
    }
    const bridge = WIRING_LINKS.find((l) => l.id === "muse-jarvis-bridge");
    expect(bridge?.state).toBe("partial"); // queue built, operator poll not live-run
  });

  it("front-app payload carries wiring + bridge for Show-me", () => {
    const fa = frontAppPayload("morning");
    expect(fa.version).toBe("2.2.0");
    expect(fa.wiring.links.length).toBe(WIRING_LINKS.length);
    expect(fa.bridge.mode).toBe("governed_queue_poll_writeback");
    expect(fa.bridge.durableStore).toBe(false); // honest, not faked
  });
});

describe("Muse bridge queue — governed poll/write-back", () => {
  beforeEach(() => resetBridgeQueueForTests());

  it("enqueue → poll → claim → write-back → Jarvis reads result", () => {
    const { message, deduplicated } = enqueueBridgeMessage({
      workspaceId: "ws1", text: "Research three partner ideas for the studio",
      idempotencyKey: "k1",
    });
    expect(deduplicated).toBe(false);
    expect(message.status).toBe("queued");
    const queue = pollBridgeQueue("ws1");
    expect(queue.map((m) => m.id)).toContain(message.id);
    expect(pollBridgeQueue("other-ws")).toHaveLength(0); // workspace isolation
    expect(claimBridgeMessage(message.id).status).toBe("claimed");
    expect(claimBridgeMessage(message.id).status).toBe("claimed"); // idempotent
    const done = writeBackBridgeResult({
      id: message.id, result: "Three partner lanes drafted.",
      evidence: "operator_writeback_test",
    });
    expect(done.status).toBe("completed");
    expect(getBridgeMessage(message.id).result).toContain("partner lanes");
    // replay same result is idempotent; different result is rejected
    expect(writeBackBridgeResult({ id: message.id,
      result: "Three partner lanes drafted." }).status).toBe("completed");
    expect(() => writeBackBridgeResult({ id: message.id, result: "changed" }))
      .toThrow(/already finalized/);
  });

  it("duplicate enqueue with same idempotency key deduplicates", () => {
    const a = enqueueBridgeMessage({ workspaceId: "ws1", text: "Status?", idempotencyKey: "dup" });
    const b = enqueueBridgeMessage({ workspaceId: "ws1", text: "Status?", idempotencyKey: "dup" });
    expect(b.deduplicated).toBe(true);
    expect(b.message.id).toBe(a.message.id);
    expect(bridgeStatus().counts.queued).toBe(1);
  });

  it("publish/send/spend intent is approval_required, never executable queue work", () => {
    const { message } = enqueueBridgeMessage({
      workspaceId: "ws1", text: "Publish this post and spend $50 on ads",
    });
    expect(message.status).toBe("approval_required");
    expect(pollBridgeQueue("ws1")).toHaveLength(0);
    expect(() => claimBridgeMessage(message.id)).toThrow(/not claimable/);
  });

  it("write-back before claim and empty/oversized text are rejected exactly", () => {
    const { message } = enqueueBridgeMessage({ workspaceId: "ws1", text: "Hello Trinity" });
    expect(() => writeBackBridgeResult({ id: message.id, result: "x" }))
      .toThrow(/claim before write-back/);
    expect(() => enqueueBridgeMessage({ workspaceId: "ws1", text: "  " }))
      .toThrow(/text is required/);
    expect(() => enqueueBridgeMessage({ workspaceId: "ws1", text: "x".repeat(2001) }))
      .toThrow(/exceeds 2000/);
    expect(() => getBridgeMessage("missing-id")).toThrow(/not found/);
  });
});
