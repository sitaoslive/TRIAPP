import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../../api/src/app.js";
import { loadConfig } from "../../api/src/config/env.js";
import { applyCoreSchema } from "../../api/src/db/schema.js";
import { SqliteDatabaseClient } from "../../api/src/db/sqlite.js";
import { createLogger } from "../../api/src/logging/logger.js";
import { FRONTEND_ACTION_REGISTRY } from "../src/lib/action-registry.js";
import {
  createRevenueBusiness,
  fetchQuantBots,
  fetchQuantStatus,
  fetchQuantStrategies,
  fetchRevenueOverview,
  quantEmergencyAction,
  quoteKdpRoyalty,
} from "../src/lib/api-client.js";

const TEST_SECRET = "revenue-quant-web-test-secret-0123456789";

describe("Partition D web: Revenue + Quant workspaces", () => {
  const openServers: Server[] = [];
  const openDbs: SqliteDatabaseClient[] = [];
  afterEach(async () => {
    for (const s of openServers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) await db.close();
  });

  it("registers Revenue/Quant actions with real API targets", () => {
    const ids = FRONTEND_ACTION_REGISTRY.map((a) => a.actionId);
    for (const id of [
      "NAV_REVENUE", "NAV_QUANT", "LOAD_REVENUE_OVERVIEW", "CREATE_REVENUE_BUSINESS",
      "KDP_STUDIO_ACTIONS", "KDP_ROYALTY_CALCULATOR", "PREPARE_MARKETING_CAMPAIGN",
      "LOAD_QUANT_STATUS", "RUN_QUANT_BACKTEST", "QUANT_EMERGENCY_CONTROL",
    ]) {
      expect(ids).toContain(id);
    }
    const targets = FRONTEND_ACTION_REGISTRY
      .filter((a) => a.actionId.includes("REVENUE") || a.actionId.includes("QUANT") || a.actionId.includes("KDP"))
      .map((a) => a.target)
      .join(" ");
    expect(targets).toContain("/v1/revenue/");
    expect(targets).toContain("/v1/quant/");
  });

  it("workspace component wires controls to the client and labels honesty states", () => {
    const source = readFileSync(
      new URL("../src/components/RevenueQuantWorkspace.tsx", import.meta.url), "utf8",
    );
    for (const marker of [
      "fetchRevenueOverview", "createRevenueBusiness", "createKdpProject",
      "quoteKdpRoyalty", "prepareMarketingCampaign", "fetchQuantStatus",
      "runQuantBacktest", "quantEmergencyAction",
      "USD 0", "manual", "kill switch", "not market data", "disabled until",
    ]) {
      expect(source).toContain(marker);
    }
    expect(source).not.toContain("Math.random");
  });

  it("client functions work end-to-end against the real API (paper, USD 0)", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);
    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db, logger: createLogger("error", () => {}),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const token = app.services.auth.signToken("owner-web-rq");
    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ slug: "web-rq", name: "Web RQ" }),
    });
    expect(wsRes.status).toBe(201);
    const workspaceId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const overview = await fetchRevenueOverview(baseUrl, workspaceId, token);
    expect(overview.verifiedRevenueCents).toBe(0);
    expect(overview.businesses).toEqual([]);
    const created = await createRevenueBusiness(baseUrl, token, {
      workspaceId, typeId: "kdp_publishing", name: "Web Press",
    });
    expect(created.business.status).toBe("active");
    expect(created.business.budget.dailySpendCapMinor).toBe(0);
    const quote = await quoteKdpRoyalty(baseUrl, token, {
      workspaceId, listPriceMinor: 999, pageCount: 84,
    });
    expect(quote.royaltyQuote.royaltyPerUnitMinor).toBeGreaterThan(0);

    const status = await fetchQuantStatus(baseUrl, workspaceId, token);
    expect(status.mode).toBe("paper");
    expect(status.liveEnabled).toBe(false);
    const strategies = await fetchQuantStrategies(baseUrl, workspaceId, token);
    expect(strategies.strategies.length).toBeGreaterThanOrEqual(10);
    const bots = await fetchQuantBots(baseUrl, workspaceId, token);
    expect(bots.bots.every((b) => b.status === "not_configured")).toBe(true);
    const paused = await quantEmergencyAction(baseUrl, token, "pause", {
      workspaceId, reason: "web test drill",
    });
    expect(paused.halts.length).toBe(1);
    const resumed = await quantEmergencyAction(baseUrl, token, "resume", { workspaceId });
    expect(resumed.halts.length).toBe(0);
  });
});
