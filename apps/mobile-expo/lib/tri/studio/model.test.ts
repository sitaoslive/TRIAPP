import { describe, expect, test } from "bun:test";

import {
  type AssetVersion, briefToCommand, EMPTY_BRIEF, groupMissions, missionOutcome, missionProgress, missionSummaryRequest, overallScore, parseBrief,
  type QualityEvidence, reviewGate, stepReady,
} from "./model";
import { samples } from "./samples";

const evidence = (over: Partial<QualityEvidence> = {}): QualityEvidence => ({
  inspector: "SENTINEL", inspected: "final file", inspectedHash: "h1", inspectedAt: "2026-12-22T12:00:00Z", verdict: "passed",
  criteria: [{ name: "a", score: 9, max: 10 }, { name: "b", score: 8, max: 10 }], criticalDefects: [], ...over,
});
const version = (over: Partial<AssetVersion> = {}): Pick<AssetVersion, "contentHash" | "quality" | "decision"> => ({
  contentHash: "h1", quality: evidence(), decision: "none", ...over,
});

describe("asset approval gate", () => {
  test("a version can be approved only after an inspection of that exact file passed with no critical defect", () => {
    expect(reviewGate(version())).toBe("ready");
  });
  test("no inspection, no approval", () => {
    expect(reviewGate(version({ quality: null }))).toBe("no_evidence");
  });
  test("an inspection of a different file does not count", () => {
    expect(reviewGate(version({ contentHash: "h2" }))).toBe("other_file");
  });
  test("a failed inspection or a critical defect stops the approval", () => {
    expect(reviewGate(version({ quality: evidence({ verdict: "failed" }) }))).toBe("failed");
    expect(reviewGate(version({ quality: evidence({ criticalDefects: ["wrong logo"] }) }))).toBe("critical_defects");
  });
  test("a version already decided cannot be decided again", () => {
    expect(reviewGate(version({ decision: "approved" }))).toBe("decided");
  });
});

describe("quality score", () => {
  test("is the inspection's own total out of 100", () => {
    expect(overallScore(evidence())).toBe(85);
  });
  test("is absent rather than invented when there is no inspection or its numbers make no sense", () => {
    expect(overallScore(null)).toBeNull();
    expect(overallScore(evidence({ criteria: [] }))).toBeNull();
    expect(overallScore(evidence({ criteria: [{ name: "a", score: 12, max: 10 }] }))).toBeNull();
  });
});

describe("project brief", () => {
  test("a step needs its essential answers before moving on", () => {
    expect(stepReady(0, EMPTY_BRIEF)).toBe(false);
    expect(stepReady(0, { ...EMPTY_BRIEF, forWhat: "ACTION LAB" })).toBe(true);
    expect(stepReady(1, { ...EMPTY_BRIEF, goal: "Launch" })).toBe(false);
    expect(stepReady(1, { ...EMPTY_BRIEF, goal: "Launch", audience: "Owners" })).toBe(true);
  });
  test("is sent to APEX in the owner's language, without blank lines, and always asks for approval before spending", () => {
    const text = briefToCommand({ ...EMPTY_BRIEF, forWhat: "ACTION LAB", goal: "Lanzar", audience: "Dueños", tone: ["Sobrio", "Cálido"] }, "es");
    expect(text).toContain("Para: ACTION LAB");
    expect(text).toContain("Tono: Sobrio, Cálido");
    expect(text).not.toContain("Mensaje:");
    expect(text).toContain("sin mi aprobación");
    expect(briefToCommand({ ...EMPTY_BRIEF, forWhat: "X" }, "en")).toContain("without my approval");
  });
  test("a saved draft that is damaged starts empty instead of failing", () => {
    expect(parseBrief("{broken")).toEqual(EMPTY_BRIEF);
    expect(parseBrief(JSON.stringify({ forWhat: "PETWISE", kind: "cover", tone: ["Warm", 3] }))).toEqual({ ...EMPTY_BRIEF, forWhat: "PETWISE", kind: "cover", tone: ["Warm"] });
  });
});

describe("missions", () => {
  test("what needs the owner is listed first, then what is moving, then what ended", () => {
    const groups = groupMissions([{ status: "completed" }, { status: "running" }, { status: "blocked" }, { status: "waiting_approval" }, { status: "failed" }, { status: "queued" }] as const);
    expect(groups.needsYou.map((m) => m.status)).toEqual(["blocked", "waiting_approval"]);
    expect(groups.inProgress.map((m) => m.status)).toEqual(["running", "queued"]);
    expect(groups.finished.map((m) => m.status)).toEqual(["completed", "failed"]);
  });
  test("progress counts only finished steps", () => {
    expect(missionProgress({ steps: [{ title: "a", status: "done" }, { title: "b", status: "running" }, { title: "c", status: "waiting" }] })).toEqual({ done: 1, total: 3 });
  });
  test("completed counts as verified only with a file and a passed independent inspection", () => {
    expect(missionOutcome({ status: "completed", artifactHash: "h", inspection: "passed" })).toBe("verified");
    expect(missionOutcome({ status: "completed", artifactHash: null, inspection: null })).toBe("unverified");
    expect(missionOutcome({ status: "completed", artifactHash: "h", inspection: null })).toBe("unverified");
    expect(missionOutcome({ status: "completed", artifactHash: "h", inspection: "failed" })).toBe("failed");
    expect(missionOutcome({ status: "running", artifactHash: null, inspection: null })).toBe("open");
  });
});

describe("demo samples", () => {
  test("exist in both languages with the same records", () => {
    const es = samples("es");
    const en = samples("en");
    expect(es.projects.map((p) => p.id)).toEqual(en.projects.map((p) => p.id));
    expect(es.missions.map((m) => m.id)).toEqual(en.missions.map((m) => m.id));
  });
  test("show no cost as spent and every gate outcome at least once", () => {
    const { projects, missions } = samples("es");
    for (const mission of missions) expect(mission.costCents ?? 0).toBe(0);
    const gates = new Set(projects.flatMap((p) => p.assets.flatMap((a) => a.versions.map(reviewGate))));
    expect([...gates].sort()).toEqual(["critical_defects", "no_evidence", "ready"]);
  });
});

describe("mission summary request", () => {
  test("carries only the title, status and description, in the owner's language", () => {
    const text = missionSummaryRequest({ title: " Launch images ", status: "blocked", description: "Make three images." }, "en");
    expect(text.split("\n").slice(1)).toEqual(["Title: Launch images", "Status: blocked", "Description: Make three images."]);
    expect(text).toContain("Do not carry anything out");
    expect(missionSummaryRequest({ title: "Imágenes", status: "running", description: null }, "es")).toContain("Descripción: no hay.");
  });
  test("always fits the server's 2000-character limit", () => {
    expect(missionSummaryRequest({ title: "t".repeat(5000), status: "running", description: "d".repeat(9000) }, "es").length).toBeLessThanOrEqual(2000);
  });
});
