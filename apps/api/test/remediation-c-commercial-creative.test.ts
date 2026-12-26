import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { QA_DIMENSIONS } from "../src/modules/cinema/creative-qa.js";
import { InMemoryCreativeProjectStore } from "../src/modules/cinema/creative-store.js";
import {
  CreativeStudioPipeline,
  type CreativeProject,
} from "../src/modules/cinema/creative-studio.js";
import { ProfitEngine } from "../src/modules/revenue/profit-engine.js";
import { CustomerJourneyEngine } from "../src/modules/revenue/customer-journey.js";

/**
 * B-012/B-014/A-016 contract tests. Provider fakes exist ONLY in this test
 * file; production pipelines block explicitly without configured providers.
 */
const RIGHTS = "a".repeat(64);
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// On-brand Trinity usage + provenance so the §10.2 rubric QA can pass.
const PROVENANCE = ["brief://launch", "licence://stock-123"];
const BRAND_USAGE = {
  colorsUsed: ["#000000", "#FF6A00", "#F4F3EF"],
  fontsUsed: ["Archivo", "Inter"],
};

function fullScores(total: number): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const dimension of QA_DIMENSIONS) scores[dimension.id] = dimension.weight;
  scores.art_direction = 15 - (100 - total);
  return scores;
}

function fullEvidence(): Record<string, string> {
  const evidence: Record<string, string> = {};
  for (const dimension of QA_DIMENSIONS) evidence[dimension.id] = `evidence://${dimension.id}`;
  return evidence;
}

/** Independent §10.2 rubric argument (evaluator != producer). */
function independentRubric() {
  return {
    evaluatorId: "sentinel-evaluator",
    evaluatorVersion: "sentinel-qa-v1",
    confidence: 0.9,
    scores: fullScores(94),
    evidence: fullEvidence(),
  };
}

function fakeProviders() {
  const renderBytes = Buffer.from("render-bytes");
  return {
    // Explicit test double: production default fails closed without a
    // durable store (P0-07), so tests inject the in-memory store.
    store: new InMemoryCreativeProjectStore<CreativeProject>(),
    approveKeyframe: async () => true,
    imageProvider: {
      isConfigured: () => true,
      generateImage: async () => ({
        provider: "openai_images" as const, model: "gpt-image-1",
        providerJobRef: "img_1", mimeType: "image/png" as const,
        bytes: Buffer.from("png-bytes"), actualCostCents: 8,
      }),
    },
    videoProvider: {
      isConfigured: () => true,
      submitVideoJob: async () => ({
        provider: "ltx_direct" as const, model: "ltx-video-pro",
        providerJobRef: "vid_job_1", status: "queued" as const,
      }),
      // Completion is byte-verified: poll returns the actual output bytes.
      pollVideoJob: async (providerJobRef: string) => ({
        provider: "ltx_direct", providerJobRef, status: "succeeded" as const,
        bytes: Buffer.from("video-bytes"), contentType: "video/mp4",
        actualCostCents: null,
      }),
    },
    voiceProvider: {
      isConfigured: () => true,
      synthesizeSpeech: async () => ({
        audioByteLength: 4, contentType: "audio/mpeg",
        audioBase64: Buffer.from("mp3!").toString("base64"),
      }),
    },
    renderProvider: {
      render: async () => ({
        providerJobRef: "render_1", outputBytes: renderBytes,
        outputChecksumSha256: sha256(renderBytes),
        sizeBytes: renderBytes.byteLength, actualCostCents: 5,
      }),
    },
    publisher: {
      publish: async () => ({ publishRef: "post_99", status: "scheduled" }),
    },
  };
}

describe("B-012 creative studio pipeline", () => {
  it("blocks explicitly without providers; never fabricates assets/render/publish", async () => {
    const studio = new CreativeStudioPipeline({
      store: new InMemoryCreativeProjectStore<CreativeProject>(),
    });
    const project = studio.createProject({
      workspaceId: "ws_1", title: "Launch",
      script: "A clear script about the product and its verified benefits.",
      brandConstraints: ["Trinity palette"], rightsEvidenceSha256: RIGHTS,
      provenanceRefs: PROVENANCE, brandUsage: BRAND_USAGE,
    });
    await expect(studio.generateAssets(project.id, { imagePrompt: "x", motionPrompt: "y" }))
      .rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    expect(studio.getProject(project.id).stage).toBe("blocked");
    expect(studio.getProject(project.id).assets).toHaveLength(0);
  });

  it("script -> assets -> render -> QA -> approval -> publish; gates enforced", async () => {
    const studio = new CreativeStudioPipeline(fakeProviders());
    const project = studio.createProject({
      workspaceId: "ws_1", title: "Launch",
      script: "A clear script about the product and its verified benefits for teams.",
      brandConstraints: ["Trinity palette"], rightsEvidenceSha256: RIGHTS,
      provenanceRefs: PROVENANCE, brandUsage: BRAND_USAGE,
    });
    // Idempotent creation.
    const again = studio.createProject({
      workspaceId: "ws_1", title: "Launch",
      script: "A clear script about the product and its verified benefits for teams.",
      brandConstraints: ["Trinity palette"], rightsEvidenceSha256: RIGHTS,
      provenanceRefs: PROVENANCE, brandUsage: BRAND_USAGE,
    });
    expect(again.id).toBe(project.id);
    expect(project.costBasis).toBe("estimate");

    await studio.generateAssets(project.id, {
      imagePrompt: "product hero", motionPrompt: "slow dolly", voiceText: "Hola",
    });
    expect(studio.getProject(project.id).stage).toBe("assets_ready");
    expect(studio.getProject(project.id).actualCostCents).toBe(8);
    await studio.completeVideoAsset(project.id);
    await studio.render(project.id);
    const qa = studio.runQa(project.id, independentRubric());
    expect(qa.stage).toBe("qa_passed");
    expect(() => studio.approve(project.id, { ownerApproved: false }))
      .toThrow(/owner approval/);
    await expect(studio.publish(project.id, { channel: "instagram", ownerApproved: true }))
      .rejects.toThrow(/approval required first/);
    studio.approve(project.id, { ownerApproved: true });
    await expect(studio.publish(project.id, { channel: "instagram", ownerApproved: false }))
      .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    const published = await studio.publish(project.id, {
      channel: "instagram", scheduleAtIso: "2026-12-21T15:00:00Z", ownerApproved: true,
    });
    expect(published.stage).toBe("published");
    expect(published.publishRef).toBe("post_99");
  });

  it("QA fails without rights evidence and blocks approval", async () => {
    const studio = new CreativeStudioPipeline(fakeProviders());
    const project = studio.createProject({
      workspaceId: "ws_1", title: "No rights",
      script: "A clear script about the product and its verified benefits for teams.",
      brandConstraints: ["Trinity palette"],
      provenanceRefs: PROVENANCE, brandUsage: BRAND_USAGE,
    });
    await studio.generateAssets(project.id, { imagePrompt: "x", motionPrompt: "y" });
    await studio.completeVideoAsset(project.id);
    await studio.render(project.id);
    const qa = studio.runQa(project.id, independentRubric());
    expect(qa.stage).toBe("qa_failed");
    expect(qa.qaChecks.find((c) => c.id === "rights_evidence")?.passed).toBe(false);
    expect(() => studio.approve(project.id, { ownerApproved: true })).toThrow(/QA must pass/);
  });
});

describe("B-014 profit engine lifecycle", () => {
  it("discover -> validate -> price -> launch-prep -> measure -> learn with labelled estimates", () => {
    const engine = new ProfitEngine();
    const opp = engine.discover({
      workspaceId: "ws_1", name: "AI audit", problem: "SMBs lack audits", audience: "agencies",
    });
    expect(opp.verifiedRevenueCents).toBe(0); // USD 0 baseline
    expect(() => engine.validate(opp.id, { evidenceRefs: [], demandSignal: "x" }))
      .toThrow(/evidence/);
    engine.validate(opp.id, { evidenceRefs: ["https://example.com/research"], demandSignal: "12 interviews" });
    const priced = engine.price(opp.id, {
      priceCents: 4900, unitCostCents: 900, expectedUnitsPerMonth: 10,
      competitorCount: 3, deliveryComplexity: "medium",
    });
    expect(priced.estimate?.basis).toBe("estimate");
    expect(priced.estimate?.monthlyProfitCents).toBe(40000);
    expect(priced.estimate?.riskScore).toBeGreaterThan(0);
    expect(() => engine.prepareLaunch(opp.id, { ownerApproved: false, checklist: ["landing"] }))
      .toThrow(/owner approval/);
    engine.prepareLaunch(opp.id, { ownerApproved: true, checklist: ["landing", "checkout test"] });
    expect(() => engine.measure(opp.id, {
      source: "synthetic sandbox run", unitsSold: 1, revenueCents: 4900, costCents: 900,
      measuredAtIso: "2026-12-20T00:00:00Z",
    })).toThrow(/synthetic/);
    expect(engine.get(opp.id).verifiedRevenueCents).toBe(0);
    engine.measure(opp.id, {
      source: "stripe.webhook:checkout.session.completed", unitsSold: 2,
      revenueCents: 9800, costCents: 1800, measuredAtIso: "2026-12-20T00:00:00Z",
    });
    expect(engine.get(opp.id).verifiedRevenueCents).toBe(9800);
    expect(engine.variance(opp.id)?.actualProfitCents).toBe(8000);
    engine.learn(opp.id, { learnings: ["agency channel converts better"] });
    expect(engine.get(opp.id).stage).toBe("learned");
  });
});

describe("B-014 customer journey sandbox end-to-end", () => {
  const product = { sku: "AUDIT-1", name: "AI Audit", priceCents: 4900, currency: "USD" };

  it("synthetic journey completes labelled synthetic and revenue stays USD 0", async () => {
    const engine = new CustomerJourneyEngine({});
    const journey = engine.start({
      workspaceId: "ws_1", product, customerName: "Synthetic Ana",
      customerEmail: "synthetic@example.com", synthetic: true,
    });
    expect(journey.dataLabel).toBe("synthetic_sandbox");
    await engine.prepareFunnel(journey.id, { ownerApproved: true });
    await engine.createCheckout(journey.id);
    await engine.verifyPayment(journey.id);
    await engine.deliver(journey.id);
    await engine.openSupport(journey.id, { subject: "Access question" });
    const done = engine.reconcile(journey.id);
    expect(done.step).toBe("reconciled");
    expect(done.reconciliation.verifiedCents).toBe(0);
    expect(done.reconciliation.matches).toBe(false);
    expect(done.history.map((h) => h.step)).toEqual([
      "product_defined", "funnel_ready", "checkout_created",
      "paid_verified", "delivered", "support_opened", "reconciled",
    ]);
  });

  it("live journey blocks without ports; with ports verifies payment by read-back", async () => {
    const blocked = new CustomerJourneyEngine({});
    const j1 = blocked.start({
      workspaceId: "ws_1", product, customerName: "Ana",
      customerEmail: "ana@example.com", synthetic: false,
    });
    await expect(blocked.prepareFunnel(j1.id, { ownerApproved: true }))
      .rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });
    expect(blocked.get(j1.id).step).toBe("blocked");

    const engine = new CustomerJourneyEngine({
      syncCrm: async () => ({ contactId: "ct_1", opportunityId: "opp_1" }),
      createCheckout: async () => ({ sessionId: "cs_1", checkoutUrl: "https://checkout.example/cs_1", mode: "live" as const }),
      verifyPayment: async () => ({ paymentStatus: "paid", amountTotalCents: 4900 }),
      deliver: async () => ({ deliveryRef: "del_1" }),
      openSupport: async () => ({ ticketRef: "tkt_1" }),
    });
    const j2 = engine.start({
      workspaceId: "ws_1", product, customerName: "Ana",
      customerEmail: "ana@example.com", synthetic: false,
    });
    await expect(engine.prepareFunnel(j2.id, { ownerApproved: false }))
      .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await engine.prepareFunnel(j2.id, { ownerApproved: true });
    await engine.createCheckout(j2.id);
    await engine.verifyPayment(j2.id);
    expect(engine.get(j2.id).verifiedRevenueCents).toBe(4900);
    await engine.deliver(j2.id);
    await engine.openSupport(j2.id, { subject: "Thanks" });
    const done = engine.reconcile(j2.id);
    expect(done.reconciliation).toMatchObject({ expectedCents: 4900, verifiedCents: 4900, matches: true });
  });
});

describe("A-016 certified skill registry matches disk", () => {
  const expected: Record<string, string> = {
    "commercial.client-proposal": "client-proposal",
    "youtube.postproduction": "youtube-postproduction",
    "research.podcast-summary": "podcast-summary",
    "youtube.performance-deep-dive": "youtube-performance-deep-dive",
    "finance.daily-reconciliation": "daily-reconciliation",
    "executive.inbox-review": "inbox-review",
    "commercial.opportunity-review": "opportunity-review",
    "commercial.client-onboarding": "client-onboarding",
    "customer-support.resolve-request": "resolve-support-request",
  };

  it("all 9 certified skills have SKILL.md, manifest, schemas and evaluations", () => {
    const skillsRoot = resolve(process.cwd(), "skills");
    expect(readdirSync(skillsRoot).sort()).toEqual(Object.values(expected).sort());
    for (const [skillId, dir] of Object.entries(expected)) {
      const base = join(skillsRoot, dir);
      for (const file of ["SKILL.md", "manifest.yaml", "CHANGELOG.md",
        join("schemas", "input.schema.json"), join("schemas", "output.schema.json"),
        join("evaluations", "cases.json")]) {
        expect(existsSync(join(base, file)), `${dir}/${file}`).toBe(true);
      }
      const manifest = readFileSync(join(base, "manifest.yaml"), "utf8");
      expect(manifest).toContain(`id: ${skillId}`);
      expect(manifest).toContain("external_delivery: approval_required");
      const skillMd = readFileSync(join(base, "SKILL.md"), "utf8");
      for (const section of ["# Objective", "# Required inputs", "# Procedure", "# Restrictions"]) {
        expect(skillMd, `${dir} ${section}`).toContain(section);
      }
      expect(skillMd.length).toBeGreaterThan(600);
      const input = JSON.parse(readFileSync(join(base, "schemas", "input.schema.json"), "utf8")) as { required: string[] };
      const output = JSON.parse(readFileSync(join(base, "schemas", "output.schema.json"), "utf8")) as { required: string[] };
      expect(input.required.length).toBeGreaterThan(0);
      expect(output.required.length).toBeGreaterThan(0);
      const cases = JSON.parse(readFileSync(join(base, "evaluations", "cases.json"), "utf8")) as { skillId: string; cases: unknown[] };
      expect(cases.skillId).toBe(skillId);
      expect(cases.cases.length).toBeGreaterThanOrEqual(2);
    }
  });
});
