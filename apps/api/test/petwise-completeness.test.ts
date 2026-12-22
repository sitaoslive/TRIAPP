import { describe, expect, it } from "vitest";
import {
  FLAGSHIP_CURRICULUM, VIDEO_PACKS, PETWISE_DESIGN, completenessScore,
  sellableGate, PETWISE_CURRENT_GATE, flagshipDeliveryManifest,
  validateDeliveryManifest, PETWISE_OFFERS_TEST,
} from "../src/modules/petwise/petwise-completeness.js";

describe("PETWISE completeness + design", () => {
  it("30-day curriculum EN/ES with worksheets/checklists, outlines not final", () => {
    expect(FLAGSHIP_CURRICULUM).toHaveLength(30);
    expect(FLAGSHIP_CURRICULUM.map((l) => l.day)).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 1));
    for (const l of FLAGSHIP_CURRICULUM) {
      expect(l.en.length).toBeGreaterThan(3); expect(l.es.length).toBeGreaterThan(3);
      expect(l.worksheetId).toContain("worksheet"); expect(l.scriptState).toBe("outline");
    }
  });
  it("video packs: specs 92-94, draft renders ~70 never publishable", () => {
    expect(VIDEO_PACKS).toHaveLength(10);
    expect(VIDEO_PACKS.every((v) => v.specScore >= 92 && !v.publishable)).toBe(true);
    expect(VIDEO_PACKS.filter((v) => v.renderState === "draft")).toHaveLength(3);
  });
  it("completeness improves but stays honestly incomplete", () => {
    expect(completenessScore("before")).toBeLessThan(completenessScore("after"));
    expect(completenessScore("after")).toBeLessThan(92);
  });
  it("sellable gate: current PETWISE blocked; only full evidence sells", () => {
    expect(PETWISE_CURRENT_GATE.sellable).toBe(false);
    expect(PETWISE_CURRENT_GATE.blockers).toContain("legal_review_pending");
    expect(sellableGate({ qualityScore: 95, criticalDefects: 0, finalAssetsInspected: true,
      legalReviewed: true, coursePublished: true, entitlementProvenStaging: true }).sellable).toBe(true);
    expect(sellableGate({ qualityScore: 95, criticalDefects: 1, finalAssetsInspected: true,
      legalReviewed: true, coursePublished: true, entitlementProvenStaging: true }).sellable).toBe(false);
  });
  it("delivery manifest EN/ES parity + checksum contract", () => {
    const m = flagshipDeliveryManifest();
    expect(m).toHaveLength(120);
    expect(validateDeliveryManifest(m).ok).toBe(true);
    expect(validateDeliveryManifest([{ id: "x", kind: "video", locale: "en",
      state: "final_inspected", sha256: null }]).ok).toBe(false);
  });
  it("design system + test offers $19/$9/$47, others inactive", () => {
    expect(PETWISE_DESIGN.screens).toContain("today_lesson");
    expect(PETWISE_DESIGN.tokens.contrastMin).toBeGreaterThanOrEqual(4.5);
    expect(PETWISE_OFFERS_TEST).toMatchObject({ flagshipUsd: 19, lifeProBumpUsd: 9,
      academyUpsellUsd: 47, mode: "test_only", othersActive: false });
  });
});
