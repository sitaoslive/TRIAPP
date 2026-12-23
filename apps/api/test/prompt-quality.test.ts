import { describe, expect, it } from "vitest";
import {
  NEGATIVE_CONSTRAINTS, PROMPT_QUALITY_GATE, QUALITY_RUBRICS, TRINITY_STYLE_LOCK,
  buildClaudeCodingPacket, buildMarketingSellingPrompt, buildStoryFirstImagePrompt,
  planIteration, scorePromptOutput,
} from "../src/modules/excellence/prompt-quality.js";

const image = {
  business: "Trinity studio", audience: "local service owners", hook: "Your ads look invisible",
  show: "owner staring at blank billboard at dawn", portray: "cinematic founder character speaking",
  sell: "WOW Reel", turn: "billboard ignites with one burnt-orange eclipse ring",
  proof: "before/after frame pair", keyword: "ICON", cta: "comment ICON",
};
const coding = {
  title: "TRI session refresh", problem: "session expires in 11 minutes",
  acceptanceCriteria: ["8h owner session", "auto-refresh before expiry"],
  filesInScope: ["apps/api/src/http/routes.ts"], mustNotChange: ["production config"],
  testsToRun: ["vitest auth suite", "lint:guards"],
};
const selling = {
  business: "TRINITY TO START", audience: "new creators", pain: "no first sale",
  desire: "first paid order", offer: "TO START pack", proof: "test checkout verified",
  priceVerified: true, keyword: "MAP", cta: "comment MAP", objections: ["no audience yet"],
};

function fullScores(domain: keyof typeof QUALITY_RUBRICS, fraction = 1): Record<string, number> {
  return Object.fromEntries(QUALITY_RUBRICS[domain].criteria.map((c) => [c.id, c.weight * fraction]));
}

describe("prompt quality system", () => {
  it("rubrics sum to 100 and gate is 92", () => {
    expect(PROMPT_QUALITY_GATE).toBe(92);
    for (const r of Object.values(QUALITY_RUBRICS)) {
      expect(r.criteria.reduce((a, c) => a + c.weight, 0)).toBe(100);
    }
  });

  it("builds story-first image prompt with style lock, negatives, complete layers", () => {
    const built = buildStoryFirstImagePrompt(image);
    expect(built.compiled.complete).toBe(true);
    expect(built.compiled.compiledText).toContain(TRINITY_STYLE_LOCK);
    expect(built.compiled.compiledText).toContain("comment ICON");
    expect(built.negativeConstraints).toEqual(NEGATIVE_CONSTRAINTS.image_story);
    expect(built.promptSha256).toHaveLength(64);
    expect(buildStoryFirstImagePrompt(image).promptSha256).toBe(built.promptSha256);
  });

  it("rejects keyword-law, accent and language violations", () => {
    expect(() => buildStoryFirstImagePrompt({ ...image, keyword: "SALE" })).toThrow(/keyword law/);
    expect(() => buildStoryFirstImagePrompt({ ...image, accentPercent: 20 })).toThrow(/<=5%/);
    expect(() => buildStoryFirstImagePrompt({ ...image, language: "es" })).toThrow(/English/);
    expect(() => buildStoryFirstImagePrompt({ ...image, hook: " " })).toThrow(/missing required/);
  });

  it("builds Claude coding packet and rejects secret values", () => {
    const built = buildClaudeCodingPacket(coding);
    expect(built.compiled.complete).toBe(true);
    expect(built.compiled.compiledText).toContain("Merge only CI green");
    expect(() => buildClaudeCodingPacket({ ...coding, problem: "key sk-1234567890abcdefghij" })).toThrow(/secret/);
    expect(() => buildClaudeCodingPacket({ ...coding, acceptanceCriteria: [] })).toThrow(/missing required/);
  });

  it("builds selling prompt only with verified price and lawful keyword", () => {
    const built = buildMarketingSellingPrompt(selling);
    expect(built.compiled.compiledText).toContain("comment MAP");
    expect(() => buildMarketingSellingPrompt({ ...selling, priceVerified: false })).toThrow(/market-checked/);
    expect(() => buildMarketingSellingPrompt({ ...selling, keyword: "ICON " })).not.toThrow();
    expect(() => buildMarketingSellingPrompt({ ...selling, keyword: "FREE" })).toThrow(/keyword law/);
  });

  it("scores >=92 pass only with independent scorer and zero critical", () => {
    const pass = scorePromptOutput({ domain: "image_story", criterionScores: fullScores("image_story", 0.95), producerId: "chatgpt-lane", scorerId: "sentinel" });
    expect(pass.total).toBe(95);
    expect(pass.pass).toBe(true);
    const self = scorePromptOutput({ domain: "image_story", criterionScores: fullScores("image_story"), producerId: "same", scorerId: "same" });
    expect(self.pass).toBe(false);
    expect(self.criticalDefects.join(" ")).toContain("self-certify");
    const critical = scorePromptOutput({ domain: "coding_packet", criterionScores: fullScores("coding_packet"), criticalDefects: ["tests not run"], producerId: "claude", scorerId: "muse" });
    expect(critical.total).toBe(100);
    expect(critical.pass).toBe(false);
    expect(critical.redoBrief[0]).toContain("CRITICAL");
  });

  it("missing criteria score zero and weakest-first redo brief is emitted", () => {
    const partial = scorePromptOutput({ domain: "marketing_selling", criterionScores: { hook_story: 4 }, producerId: "a", scorerId: "b" });
    expect(partial.pass).toBe(false);
    expect(partial.criticalDefects.some((d) => d.includes("missing criterion"))).toBe(true);
    expect(partial.weakest[0]!.lost).toBeGreaterThan(0);
    expect(partial.redoBrief.length).toBeGreaterThan(1);
  });

  it("iteration loop accepts, redoes max 3, then escalates", () => {
    expect(planIteration({ attempts: [{ total: 95, pass: true }] }).action).toBe("accept");
    expect(planIteration({ attempts: [{ total: 80, pass: false }] }).action).toBe("redo");
    const stuck = planIteration({ attempts: [{ total: 80, pass: false }, { total: 79, pass: false }] });
    expect(stuck.reason).toContain("change the story");
    expect(planIteration({ attempts: [{ total: 80, pass: false }, { total: 85, pass: false }, { total: 88, pass: false }] }).action).toBe("escalate_owner");
  });
});
