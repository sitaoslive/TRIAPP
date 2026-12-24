import { describe, expect, it } from "vitest";
import {
  ingestModelProposals, verifyReceiptChain,
} from "../src/modules/providers/nexus-proposal-bridge.js";
import type { ToolPolicy } from "../src/modules/providers/claude-contract.js";

const NOW = Date.parse("2026-12-24T18:24:00Z");
const policy: ToolPolicy = {
  businessId: "trinity-studio",
  allowedTools: ["draft_post", "send_email"],
  irreversibleTools: ["send_email"],
  remainingBudgetCents: 500,
};
const batch = (items: object[]) => JSON.stringify(items);
const ok = {
  tool: "draft_post", businessId: "trinity-studio", args: { topic: "map" },
  idempotencyKey: "k1", reservationCents: 100,
};

describe("nexus proposal bridge", () => {
  it("queues valid proposals as awaiting_nexus, never executes, decrements budget", () => {
    const r = ingestModelProposals(batch([ok]), policy, new Set(), NOW);
    expect(r.queued).toHaveLength(1);
    expect(r.queued[0]?.status).toBe("awaiting_nexus");
    expect(r.remainingBudgetCents).toBe(400);
    expect(verifyReceiptChain(r.receipts)).toBe(true);
  });

  it("malformed model output rejects whole batch with receipt, queues nothing", () => {
    const r = ingestModelProposals("not json", policy, new Set(), NOW);
    expect(r.queued).toHaveLength(0);
    expect(r.receipts[0]?.outcome).toBe("batch_rejected");
    expect(verifyReceiptChain(r.receipts)).toBe(true);
  });

  it("duplicate idempotency key in batch and replayed from prior batch both rejected", () => {
    const dup = ingestModelProposals(batch([ok, ok]), policy, new Set(), NOW);
    expect(dup.queued).toHaveLength(1);
    expect(dup.rejected[0]?.reason).toBe("duplicate_idempotency_key");
    const replay = ingestModelProposals(batch([ok]), policy, new Set(["k1"]), NOW);
    expect(replay.queued).toHaveLength(0);
    expect(replay.rejected[0]?.reason).toBe("duplicate_idempotency_key");
  });

  it("budget decrements across batch: second proposal exceeding remainder rejected", () => {
    const big = { ...ok, idempotencyKey: "k2", reservationCents: 450 };
    const r = ingestModelProposals(batch([ok, big]), policy, new Set(), NOW);
    expect(r.queued).toHaveLength(1);
    expect(r.rejected[0]?.reason).toBe("budget_exceeded");
    expect(r.remainingBudgetCents).toBe(400);
  });

  it("irreversible tool without approval, cross-business, excluded business, secret args rejected", () => {
    const r = ingestModelProposals(batch([
      { ...ok, tool: "send_email", idempotencyKey: "a" },
      { ...ok, businessId: "petwise", idempotencyKey: "b" },
      { ...ok, businessId: "lex", idempotencyKey: "c" },
      { ...ok, args: { note: "api_key=supersecretvalue123" }, idempotencyKey: "d" },
    ]), policy, new Set(), NOW);
    expect(r.queued).toHaveLength(0);
    expect(r.rejected.map((x) => x.reason)).toEqual([
      "approval_required", "cross_business", "excluded_business", "secret_in_args",
    ]);
    expect(verifyReceiptChain(r.receipts)).toBe(true);
  });

  it("receipt chain tampering is detected", () => {
    const r = ingestModelProposals(batch([ok]), policy, new Set(), NOW);
    const tampered = r.receipts.map((x) => ({ ...x, reservationCents: 0 }));
    expect(verifyReceiptChain(tampered)).toBe(false);
  });
});
