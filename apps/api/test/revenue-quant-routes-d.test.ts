import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import {
  resolveBookSpecs, runPrintPreflight, sha256Hex,
} from "../src/modules/revenue-engine/index.js";
import { buildKdpCoverPdf, buildKdpInteriorPdf } from "./kdp-pdf-fixtures.js";

/**
 * Partition D integration: /v1/revenue/* + /v1/quant/* routes, approval
 * gates, actor enforcement, and JARVIS revenue/quant command mapping.
 * Sandbox only: paper mode, USD 0 verified revenue, nothing published.
 */
const TEST_SECRET = "revenue-quant-routes-test-secret-0123456789";

describe("Partition D: revenue + quant routes", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (closers.length > 0) await closers.pop()?.();
  });

  async function startApp() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({
        NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error",
        TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET, TRINITY_PREPAID_ONLY: "true",
      }),
      db, logger: createLogger("error", () => {}),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    const req = async (
      method: string, path: string, token?: string, body?: unknown,
    ): Promise<{ status: number; json: Record<string, unknown> }> => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };
    const owner = app.services.auth.signToken("owner-rq");
    const created = await req("POST", "/v1/workspaces", owner, {
      slug: "rq-workspace", name: "RQ Workspace",
    });
    expect(created.status).toBe(201);
    const workspaceId = (created.json.workspace as { id: string }).id;
    await app.services.workspaces.addMember({
      workspaceId, actorUserId: "owner-rq", targetUserId: "admin-rq", role: "admin",
    });
    await app.services.workspaces.addMember({
      workspaceId, actorUserId: "owner-rq", targetUserId: "member-rq", role: "member",
    });
    return {
      app, req, workspaceId, owner,
      admin: app.services.auth.signToken("admin-rq"),
      member: app.services.auth.signToken("member-rq"),
      outsider: app.services.auth.signToken("outsider-rq"),
    };
  }

  it("enforces auth + workspace isolation and reports USD 0 honestly", async () => {
    const { req, workspaceId, owner, outsider } = await startApp();
    expect((await req("GET", `/v1/revenue/overview?workspaceId=${workspaceId}`)).status).toBe(401);
    expect((await req("GET", `/v1/revenue/overview?workspaceId=${workspaceId}`, outsider)).status).toBe(403);
    expect((await req("GET", `/v1/quant/status?workspaceId=${workspaceId}`, outsider)).status).toBe(403);
    const overview = await req("GET", `/v1/revenue/overview?workspaceId=${workspaceId}`, owner);
    expect(overview.status).toBe(200);
    expect(overview.json.verifiedRevenueCents).toBe(0);
    expect(overview.json.businesses).toEqual([]);
    const types = await req("GET", `/v1/revenue/business-types?workspaceId=${workspaceId}`, owner);
    expect((types.json.businessTypes as unknown[]).length).toBe(20);
    expect((types.json.brands as unknown[]).length).toBe(8);
    const status = await req("GET", `/v1/quant/status?workspaceId=${workspaceId}`, owner);
    expect(status.json.mode).toBe("paper");
    expect(status.json.liveEnabled).toBe(false);
    expect((status.json.broker as { live: string }).live).toBe("not_configured");
    expect(status.json.orderRoutingConfigured).toBe(false);
  });

  it("gates mode/budget escalation behind consumable approvals (non-owner)", async () => {
    const { req, workspaceId, owner, admin, member } = await startApp();
    const biz = await req("POST", "/v1/revenue/businesses", owner, {
      workspaceId, typeId: "kdp_publishing", name: "Trinity Press Books",
    });
    expect(biz.status).toBe(201);
    const businessId = (biz.json.business as { id: string }).id;
    // Member cannot create; admin cannot escalate mode without approval.
    expect((await req("POST", "/v1/revenue/businesses", member, {
      workspaceId, typeId: "digital_printables", name: "Member Biz",
    })).status).toBe(403);
    expect((await req("POST", "/v1/revenue/businesses/mode", admin, {
      workspaceId, businessId, mode: "controlled",
    })).status).toBe(403);
    expect((await req("POST", "/v1/revenue/businesses/budget", admin, {
      workspaceId, businessId, dailySpendCapMinor: 100, monthlySpendCapMinor: 1000,
    })).status).toBe(403);
    // Approval flow: admin requests, owner approves, admin consumes once.
    const approval = await req("POST", "/v1/approvals", admin, {
      workspaceId, actionType: "revenue.business.mode_escalation", targetId: businessId,
      summary: "Escalate to controlled", estimatedCostCents: 0,
      payload: { businessId, mode: "controlled" },
    });
    expect(approval.status).toBe(201);
    const approvalId = (approval.json.approval as { id: string }).id;
    expect((await req("POST", "/v1/approvals/decide", owner, {
      workspaceId, approvalId, decision: "approved", reason: "owner reviewed",
    })).status).toBe(200);
    const escalated = await req("POST", "/v1/revenue/businesses/mode", admin, {
      workspaceId, businessId, mode: "controlled", approvalId,
    });
    expect(escalated.status).toBe(200);
    expect(escalated.json.authorization).toBe("approval_consumed");
    // Single-use: replaying the approval fails closed.
    expect((await req("POST", "/v1/revenue/businesses/mode", admin, {
      workspaceId, businessId, mode: "advanced", approvalId,
    })).status).toBe(403);
    // Pause is admin; resume/emergency are owner-only.
    expect((await req("POST", "/v1/revenue/businesses/pause", admin, {
      workspaceId, businessId, reason: "review",
    })).status).toBe(200);
    expect((await req("POST", "/v1/revenue/businesses/resume", admin, {
      workspaceId, businessId,
    })).status).toBe(403);
    expect((await req("POST", "/v1/revenue/businesses/resume", owner, {
      workspaceId, businessId, actorKind: "ai",
    })).status).toBe(403);
    expect((await req("POST", "/v1/revenue/businesses/resume", owner, {
      workspaceId, businessId,
    })).status).toBe(200);
    // Cross-workspace detail is invisible.
    const other = await req("POST", "/v1/workspaces", owner, {
      slug: "rq-other", name: "Other",
    });
    const otherId = (other.json.workspace as { id: string }).id;
    expect((await req(
      "GET", `/v1/revenue/businesses/detail?workspaceId=${otherId}&businessId=${businessId}`, owner,
    )).status).toBe(404);
  });

  it("runs the KDP studio, products, marketplaces, finance, and marketing prep", async () => {
    const { req, workspaceId, owner, admin } = await startApp();
    const biz = await req("POST", "/v1/revenue/businesses", owner, {
      workspaceId, typeId: "kdp_publishing", name: "Press",
    });
    const businessId = (biz.json.business as { id: string }).id;

    const pilots = await req("GET", `/v1/revenue/pilot-catalogue?workspaceId=${workspaceId}`, owner);
    expect((pilots.json.pilots as unknown[]).length).toBe(10);

    const assess = await req("POST", "/v1/revenue/opportunity/assess", admin, {
      workspaceId, businessId, title: "Coloring book",
      criteria: [{ key: "demand", score: 80, confidence: 0.2, evidence: [] }],
      compliance: { status: "unknown", checks: [], evidence: [] },
      budget: { estimatedSetupCostMinor: 0, availableBudgetMinor: 0, currency: "USD" },
      scenarios: {
        unitsPerMonth: { conservative: 0, base: 1, optimistic: 2 },
        priceMinor: 999, unitCostMinor: 300, monthlyFixedCostMinor: 0,
        currency: "USD", evidence: [],
      },
    });
    expect(assess.status).toBe(200);
    expect((assess.json.assessment as { verdict: string }).verdict).not.toBe("pursue");

    const project = await req("POST", "/v1/revenue/kdp/projects", admin, {
      workspaceId, businessId, category: "adult_coloring",
      workingTitle: "Botanical Calm", authorName: "Trinity Press",
      specs: { illustrationCount: 40 },
    });
    expect(project.status).toBe(201);
    const projectId = (project.json.project as { id: string }).id;
    expect((await req("POST", "/v1/revenue/kdp/projects/metadata", admin, {
      workspaceId, projectId, description: "Botanical illustrations to color.",
      keywords: ["botanical coloring book"], bisacCategories: ["ART015000"],
      listPriceMinor: 999,
      aiDeclaration: { text: "none", images: "ai_generated", translations: "none", tools: ["test-image-tool"] },
    })).status).toBe(200);
    const rights = await req("POST", "/v1/revenue/kdp/projects/rights-screen", admin, {
      workspaceId, projectId,
    });
    expect((rights.json.rightsScreen as { passed: boolean }).passed).toBe(true);
    const preflight = await req("POST", "/v1/revenue/kdp/projects/preflight", admin, {
      workspaceId, projectId,
    });
    expect((preflight.json.preflight as { passed: boolean }).passed).toBe(true);
    const quote = await req("POST", "/v1/revenue/kdp/projects/royalty-quote", admin, {
      workspaceId, projectId,
    });
    expect(quote.status).toBe(200);
    expect((quote.json.royaltyQuote as { royaltyPerUnitMinor: number }).royaltyPerUnitMinor)
      .toBeGreaterThan(0);
    const disclosure = await req("POST", "/v1/revenue/kdp/disclosure", owner, {
      workspaceId,
      declaration: { text: "none", images: "ai_generated", translations: "none", tools: ["test-image-tool"] },
    });
    expect((disclosure.json.disclosure as { disclosureRequired: boolean }).disclosureRequired).toBe(true);
    // P0-08: package endpoint requires actual bytes (contentBase64)
    // matching the project spec (40 illustrations => 84 pages, 8.5x11).
    const kdpSpecs = resolveBookSpecs({ illustrationCount: 40 });
    const kdpPreflight = runPrintPreflight(kdpSpecs);
    const interiorBytes = buildKdpInteriorPdf(kdpSpecs, kdpPreflight);
    const coverBytes = buildKdpCoverPdf(kdpPreflight);
    const files = [
      {
        role: "interior_pdf", filename: "interior.pdf",
        sha256: sha256Hex(interiorBytes),
        contentBase64: interiorBytes.toString("base64"),
      },
      {
        role: "cover_pdf", filename: "cover.pdf",
        sha256: sha256Hex(coverBytes),
        contentBase64: coverBytes.toString("base64"),
      },
    ];
    // Metadata-only (hash without bytes) fails closed with a clear error.
    const metadataOnly = await req("POST", "/v1/revenue/kdp/projects/package", owner, {
      workspaceId, projectId,
      files: files.map(({ contentBase64: _bytes, ...rest }) => rest),
    });
    expect(metadataOnly.status).toBe(400);
    expect(JSON.stringify(metadataOnly.json)).toMatch(/metadata-only/);
    expect((await req("POST", "/v1/revenue/kdp/projects/package", admin, {
      workspaceId, projectId, files,
    })).status).toBe(403);
    const pkg = await req("POST", "/v1/revenue/kdp/projects/package", owner, {
      workspaceId, projectId, files,
    });
    expect(pkg.status).toBe(201);
    expect((pkg.json.package as { mode: string }).mode).toBe("manual_required");

    // Products + bundle + publish-ready gate.
    const mkProduct = async (name: string) => {
      const res = await req("POST", "/v1/revenue/products", admin, {
        workspaceId, businessId, name, basePriceMinor: 1200,
        licenseTiers: [{
          id: "personal", priceMinor: 1200, currency: "USD",
          maxEndProducts: null, resaleOfSourceAllowed: false, attributionRequired: false,
        }],
      });
      expect(res.status).toBe(201);
      return (res.json.product as { id: string }).id;
    };
    const p1 = await mkProduct("Planner Pack");
    const p2 = await mkProduct("Tracker Pack");
    expect((await req("POST", "/v1/revenue/products/publish-ready", admin, {
      workspaceId, productId: p1,
    })).status).toBe(403);
    expect((await req("POST", "/v1/revenue/products/files", admin, {
      workspaceId, productId: p1, filename: "planner.pdf", format: "pdf",
      sha256: "c".repeat(64), byteSize: 1024, role: "deliverable",
    })).status).toBe(201);
    const ready = await req("POST", "/v1/revenue/products/publish-ready", owner, {
      workspaceId, productId: p1,
    });
    expect((ready.json.product as { status: string }).status).toBe("publish_ready");
    expect((await req("POST", "/v1/revenue/bundles", admin, {
      workspaceId, businessId, name: "Bundle", componentProductIds: [p1, p2], priceMinor: 1900,
    })).status).toBe(201);

    // Marketplaces stay honest.
    const kdpEval = await req("POST", "/v1/revenue/marketplaces/evaluate", admin, {
      workspaceId, marketplaceId: "kdp",
    });
    expect((kdpEval.json.connection as { state: string }).state).toBe("manual_required");
    const etsyEval = await req("POST", "/v1/revenue/marketplaces/evaluate", admin, {
      workspaceId, marketplaceId: "etsy",
    });
    expect((etsyEval.json.connection as { state: string }).state).toBe("not_configured");
    expect((await req("POST", "/v1/revenue/marketplaces/verify", owner, {
      workspaceId, marketplaceId: "kdp", outcome: "connected", evidenceRef: "fake-evidence",
    })).status).toBe(409);

    // Finance + KDP report import/reconcile (idempotent ingest).
    const csvText = [
      "Date,Title,ASIN,Units Sold,Royalty,Currency,Marketplace,Format",
      "2026-12-01,Botanical Calm,B0TEST1234,2,3.50,USD,US,paperback",
    ].join("\n");
    const imported = await req("POST", "/v1/revenue/kdp/reports/import", admin, {
      workspaceId, csvText, ingestBusinessId: businessId,
    });
    expect(imported.status).toBe(200);
    expect((imported.json.ingest as { recorded: number }).recorded).toBe(1);
    const reimported = await req("POST", "/v1/revenue/kdp/reports/import", admin, {
      workspaceId, csvText, ingestBusinessId: businessId,
    });
    expect((reimported.json.ingest as { duplicates: number }).duplicates).toBe(1);
    const reconciled = await req("POST", "/v1/revenue/kdp/reports/reconcile", admin, {
      workspaceId, csvText,
      expectations: [{ asin: "B0TEST1234", expectedRoyaltyPerUnitMinor: 175, currency: "USD" }],
    });
    expect((reconciled.json.reconciliation as { matchedCount: number }).matchedCount).toBe(1);
    const report = await req(
      "GET", `/v1/revenue/finance/report?workspaceId=${workspaceId}&basis=actual`, owner,
    );
    expect((report.json.outstandingRoyalties as Array<{ outstandingMinor: number }>)[0]
      ?.outstandingMinor).toBe(350);
    const breakEven = await req("POST", "/v1/revenue/finance/break-even", owner, {
      workspaceId, fixedCostsMinor: 1000, priceMinor: 999, unitCostMinor: 499,
    });
    expect((breakEven.json.breakEven as { units: number }).units).toBe(2);

    // Marketing preparation is approval-gated and never publishes.
    expect((await req("POST", "/v1/revenue/marketing/campaigns/prepare", admin, {
      workspaceId, businessId, channel: "ghl_social_planner",
      title: "Launch", copy: "New coloring book", audience: "opted-in list",
    })).status).toBe(403);
    const campaign = await req("POST", "/v1/revenue/marketing/campaigns/prepare", owner, {
      workspaceId, businessId, channel: "ghl_social_planner",
      title: "Launch", copy: "New coloring book", audience: "opted-in list",
    });
    expect(campaign.status).toBe(201);
    expect((campaign.json.campaign as { status: string }).status).toBe("prepared_not_published");
  });

  it("enforces quant actor rules: AI cannot change mode, resume, or go live", async () => {
    const { req, workspaceId, owner, admin } = await startApp();
    expect((await req("POST", "/v1/quant/mode", owner, {
      workspaceId, mode: "research", actorKind: "ai",
    })).status).toBe(403);
    expect((await req("POST", "/v1/quant/mode", admin, {
      workspaceId, mode: "research",
    })).status).toBe(403);
    const live = await req("POST", "/v1/quant/mode", owner, {
      workspaceId, mode: "restricted_live",
    });
    expect(live.status).toBe(400); // no authorization/certification/broker: fail-closed
    expect((await req("POST", "/v1/quant/mode", owner, {
      workspaceId, mode: "research",
    })).status).toBe(200);
    expect((await req("POST", "/v1/quant/mode", owner, {
      workspaceId, mode: "paper",
    })).status).toBe(200);
    expect((await req("POST", "/v1/quant/emergency/kill", owner, {
      workspaceId, reason: "drill", actorKind: "ai",
    })).status).toBe(403);
    expect((await req("POST", "/v1/quant/emergency/kill", owner, {
      workspaceId, reason: "drill",
    })).status).toBe(200);
    expect((await req("POST", "/v1/quant/emergency/resume", owner, {
      workspaceId, actorKind: "ai",
    })).status).toBe(403);
    expect((await req("POST", "/v1/quant/emergency/resume", admin, {
      workspaceId,
    })).status).toBe(403);
    expect((await req("POST", "/v1/quant/emergency/resume", owner, {
      workspaceId,
    })).status).toBe(200);
  });

  it("runs signals/backtest/analytics/bots/experiments and risk-gated paper orders", async () => {
    const { req, workspaceId, owner, admin } = await startApp();
    const bars = Array.from({ length: 80 }, (_, i) => {
      const close = 100 + i * 0.5;
      return {
        symbol: "TEST", timestamp: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
        open: close - 0.2, high: close + 0.4, low: close - 0.4, close, volume: 1_000_000,
      };
    });
    const series = [{
      symbol: "TEST", source: "deterministic-test-fixture",
      fetchedAt: new Date().toISOString(), bars,
    }];
    const strategies = await req("GET", `/v1/quant/strategies?workspaceId=${workspaceId}`, owner);
    expect((strategies.json.strategies as unknown[]).length).toBeGreaterThanOrEqual(10);
    const signals = await req("POST", "/v1/quant/signals", owner, {
      workspaceId, strategyId: "trend-ma-cross", series,
    });
    expect(signals.status).toBe(200);
    expect(Array.isArray(signals.json.signals)).toBe(true);
    const backtest = await req("POST", "/v1/quant/backtest", owner, {
      workspaceId, strategyId: "trend-ma-cross", series, initialCash: 10000,
    });
    expect(backtest.status).toBe(200);
    expect(backtest.json.environment).toBe("simulated");
    const analytics = await req("POST", "/v1/quant/analytics", owner, {
      workspaceId, equityCurve: [10000, 10100, 10050, 10200],
    });
    expect((analytics.json.analytics as { environment: string }).environment).toBe("simulated");
    const bots = await req("GET", `/v1/quant/bots?workspaceId=${workspaceId}`, owner);
    const botList = bots.json.bots as Array<{ status: string }>;
    expect(botList.length).toBeGreaterThan(0);
    expect(botList.every((b) => b.status === "not_configured")).toBe(true);
    const experiment = await req("POST", "/v1/quant/experiments", admin, {
      workspaceId, strategyId: "trend-ma-cross", strategyVersion: "1",
      codeVersion: "test", datasetFingerprint: "fixture-fingerprint",
      datasetDescription: "deterministic fixture", params: {}, seed: 42,
      assumptions: ["no live data"], inSampleSharpe: 0, outOfSampleSharpe: 0,
      totalReturn: 0, maxDrawdown: 0,
    });
    expect(experiment.status).toBe(201);
    const experiments = await req("GET", `/v1/quant/experiments?workspaceId=${workspaceId}`, owner);
    expect((experiments.json.experiments as unknown[]).length).toBe(1);

    // Paper order under the default fail-closed risk policy is rejected
    // with explicit codes, and the idempotency key dedupes the intent.
    const orderBody = {
      workspaceId, idempotencyKey: "paper-order-1",
      draft: {
        symbol: "TEST", side: "buy", quantity: 1, assetClass: "etf",
        strategyId: "trend-ma-cross", accountId: "paper-main", referencePrice: 100,
      },
      riskContext: {
        account: {
          accountId: "paper-main", mode: "paper", cash: 10000, equity: 10000,
          positions: [], dailyRealizedPnl: 0, peakEquity: 10000,
          openOrderCount: 0, ordersLastHour: 0,
        },
        quote: { symbol: "TEST", timestamp: new Date().toISOString(), bid: 99.9, ask: 100.1, last: 100 },
        latestVolume: 1_000_000, dataTimestamp: new Date().toISOString(),
        prices: { TEST: 100 },
      },
      paperQuotes: [{ symbol: "TEST", timestamp: new Date().toISOString(), bid: 99.9, ask: 100.1, last: 100 }],
    };
    const order = await req("POST", "/v1/quant/orders/paper", admin, orderBody);
    expect(order.status).toBe(201);
    const orderResult = order.json.order as { intentId: string; state: string; rejections: string[] };
    expect(orderResult.state).not.toBe("filled");
    expect(orderResult.rejections.length).toBeGreaterThan(0);
    const duplicate = await req("POST", "/v1/quant/orders/paper", admin, orderBody);
    expect(duplicate.status).toBe(200);
    expect((duplicate.json.order as { intentId: string; duplicate: boolean }).intentId)
      .toBe(orderResult.intentId);
    expect((duplicate.json.order as { duplicate: boolean }).duplicate).toBe(true);
  });

  it("maps natural-language commands to real status and never authorizes spend/publish/live", async () => {
    const { req, workspaceId, owner } = await startApp();
    const command = async (text: string) => {
      const res = await req("POST", "/v1/jarvis/command", owner, {
        workspaceId, command: text,
      });
      expect(res.status).toBe(200);
      return res.json.result as { intent: string; summary: string; executedDeterministically: boolean };
    };
    expect((await command("Which businesses are profitable?")).intent)
      .toBe("REVENUE_PORTFOLIO_STATUS");
    expect((await command("Prepara la especificación de un libro para colorear")).intent)
      .toBe("REVENUE_COLORING_BOOK_SPEC");
    expect((await command("Convert this to a printable")).intent)
      .toBe("REVENUE_PRINTABLE_SPEC");
    expect((await command("Show pending payouts")).intent).toBe("REVENUE_PENDING_PAYOUTS");
    expect((await command("Quant risk policy")).intent).toBe("QUANT_RISK_POLICY");
    expect((await command("Run a quant backtest research")).intent).toBe("QUANT_RESEARCH");
    expect((await command("Pause quant trading")).intent).toBe("QUANT_PAUSE");
    const status = await req("GET", `/v1/quant/status?workspaceId=${workspaceId}`, owner);
    expect((status.json.halts as unknown[]).length).toBe(1);
    const publish = await command("Publish the coloring book now");
    expect(publish.intent).toBe("REQUIRES_OWNER_APPROVAL");
    expect(publish.executedDeterministically).toBe(false);
    const live = await command("Start live trade quant now");
    expect(live.intent).toBe("REQUIRES_OWNER_APPROVAL");
    const direct = await req("POST", "/v1/revenue-quant/command", owner, {
      workspaceId, command: "quant status",
    });
    expect(direct.status).toBe(200);
  });
});
