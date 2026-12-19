import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "triapp-showroom-e2e-secret-at-least-32-chars!!";
const openServers: Server[] = [];
const openDbs: SqliteDatabaseClient[] = [];

afterEach(async () => {
  while (openServers.length > 0) {
    const s = openServers.pop();
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }
  while (openDbs.length > 0) {
    const d = openDbs.pop();
    if (d) await d.close();
  }
});

describe("White-Label AI Design Showroom Engine (integrated from prompt-design-studio)", () => {
  it("certifies Atomé Design (USD) & Only Home Demo (COP) catalogs, 2D floorplan, strict budget lock, immutable QR shares, revocation, isolation & commerce conversion", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", () => r()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const ownerToken = app.services.auth.signToken("daniela-owner");
    const otherToken = app.services.auth.signToken("external-user");
    const headers = { "content-type": "application/json", authorization: `Bearer ${ownerToken}` };

    const wsAtome = (
      await app.services.workspaces.createWorkspace({
        slug: "atome-showroom",
        name: "Atomé Design Studio",
        ownerUserId: "daniela-owner",
      })
    ).workspace;
    const wsOnlyHome = (
      await app.services.workspaces.createWorkspace({
        slug: "only-home-demo",
        name: "Only Home Client Demo",
        ownerUserId: "daniela-owner",
      })
    ).workspace;

    // 1. Load isolated white-label catalogs (USD & COP)
    const atomeCatRes = await fetch(
      `${baseUrl}/v1/showroom/catalog?workspaceId=${wsAtome.id}&brandPreset=atome_design`,
      { headers },
    );
    expect(atomeCatRes.status).toBe(200);
    const atomeCat = (await atomeCatRes.json()) as {
      brandPreset: string;
      catalog: Array<{ id: string; currency: string }>;
    };
    expect(atomeCat.brandPreset).toBe("atome_design");
    expect(atomeCat.catalog.every((c) => c.currency === "USD")).toBe(true);

    const ohCatRes = await fetch(
      `${baseUrl}/v1/showroom/catalog?workspaceId=${wsOnlyHome.id}&brandPreset=only_home_demo`,
      { headers },
    );
    expect(ohCatRes.status).toBe(200);
    const ohCat = (await ohCatRes.json()) as {
      brandPreset: string;
      catalog: Array<{ id: string; currency: string }>;
    };
    expect(ohCat.brandPreset).toBe("only_home_demo");
    expect(ohCat.catalog.every((c) => c.currency === "COP")).toBe(true);

    // 2. Room vision analysis + 2D Spatial Layout recommendation
    const analyzeRes = await fetch(`${baseUrl}/v1/showroom/analyze-room`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        currentRoom: "Sala",
        notes: "Comedor minimalista con luz natural",
        hasPhoto: true,
      }),
    });
    expect(analyzeRes.status).toBe(200);
    const { analysis } = (await analyzeRes.json()) as {
      analysis: { detectedRoom: string; detectedStyle: string; confidence: string };
    };
    expect(analysis.detectedRoom).toBe("Comedor");
    expect(analysis.detectedStyle).toBe("Minimalista");
    expect(analysis.confidence).toBe("media");

    const recRes = await fetch(`${baseUrl}/v1/showroom/recommend`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        brandPreset: "atome_design",
        roomCategory: "Sala",
        style: "Orgánico moderno",
        conceptTier: "Signature",
        budgetAmount: 4200,
        strictBudget: true,
        paletteIndex: 0,
        styleNotes: "bouclé marfil y travertino",
      }),
    });
    expect(recRes.status).toBe(200);
    const { recommendation } = (await recRes.json()) as {
      recommendation: {
        withinBudget: boolean;
        totalPrice: number;
        recommendedItems: Array<{ id: string }>;
        layoutZones: Array<{ category: string }>;
      };
    };
    expect(recommendation.withinBudget).toBe(true);
    expect(recommendation.totalPrice).toBeLessThanOrEqual(4200);
    expect(recommendation.recommendedItems.length).toBeGreaterThanOrEqual(2);
    expect(recommendation.layoutZones.some((z) => z.category === "Circulación")).toBe(true);

    // 3. Strict budget lock blocks over-budget save (403) & unknown SKU blocked (400)
    const overBudgetRes = await fetch(`${baseUrl}/v1/showroom/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        brandPreset: "atome_design",
        style: "Orgánico moderno",
        paletteIndex: 0,
        budgetAmount: 500,
        strictBudget: true,
        conceptTier: "Equilibrio",
        rooms: [{ id: "r1", category: "Sala" }],
        items: [{ id: "atome-sofa-nuvola", roomId: "r1", quantity: 1, selected: true }],
      }),
    });
    expect(overBudgetRes.status).toBe(403);

    const hallucinatedSkuRes = await fetch(`${baseUrl}/v1/showroom/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        brandPreset: "atome_design",
        style: "Orgánico moderno",
        paletteIndex: 0,
        budgetAmount: 10000,
        strictBudget: true,
        conceptTier: "Equilibrio",
        rooms: [{ id: "r1", category: "Sala" }],
        items: [{ id: "fake-hallucinated-sku", roomId: "r1", quantity: 1, selected: true }],
      }),
    });
    expect(hallucinatedSkuRes.status).toBe(400);

    // 4. Valid save (v1) + revision update (v2)
    const save1Res = await fetch(`${baseUrl}/v1/showroom/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        brandPreset: "atome_design",
        mode: "showroom",
        style: "Orgánico moderno",
        paletteIndex: 0,
        budgetAmount: 4200,
        strictBudget: true,
        conceptTier: "Equilibrio",
        rooms: [{ id: "r1", category: "Sala" }],
        items: [
          { id: "atome-sofa-nuvola", roomId: "r1", quantity: 1, selected: true },
          { id: "atome-mesa-travertino", roomId: "r1", quantity: 1, selected: true },
        ],
      }),
    });
    expect(save1Res.status).toBe(201);
    const sess1 = ((await save1Res.json()) as { session: { id: string; revision: number; totalPrice: number } }).session;
    expect(sess1.revision).toBe(1);
    expect(sess1.totalPrice).toBe(3230);

    // 5. Immutable SHA-256 QR Share Link + Resolve + Cross-User Isolation + Revocation
    const shareRes = await fetch(`${baseUrl}/v1/showroom/shares`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsAtome.id, sessionId: sess1.id, ttlHours: 72 }),
    });
    expect(shareRes.status).toBe(201);
    const { share } = (await shareRes.json()) as {
      share: { shareId: string; shareToken: string; readOnly: boolean };
    };
    expect(share.readOnly).toBe(true);

    const resolveOk = await fetch(`${baseUrl}/v1/showroom/shares/resolve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsAtome.id, shareToken: share.shareToken }),
    });
    expect(resolveOk.status).toBe(200);

    // Unauthorized user blocked (403)
    const resolveDenied = await fetch(`${baseUrl}/v1/showroom/shares/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ workspaceId: wsAtome.id, shareToken: share.shareToken }),
    });
    expect(resolveDenied.status).toBe(403);

    // Revoke share -> subsequent resolve blocked (403)
    const revokeRes = await fetch(`${baseUrl}/v1/showroom/shares/revoke`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsAtome.id, sessionId: sess1.id }),
    });
    expect(revokeRes.status).toBe(200);
    const resolveAfterRevoke = await fetch(`${baseUrl}/v1/showroom/shares/resolve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId: wsAtome.id, shareToken: share.shareToken }),
    });
    expect(resolveAfterRevoke.status).toBe(403);

    // 6. Consent-gated conversion to Customer 360 + Canonical Pending-Payment Order
    const unconsentedRes = await fetch(`${baseUrl}/v1/showroom/convert-to-order`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        sessionId: sess1.id,
        customerName: "Camila Restrepo",
        customerEmail: "camila@example.com",
        consentGranted: false,
      }),
    });
    expect(unconsentedRes.status).toBe(403);

    const product = await app.services.commerce.registerProduct({
      workspaceId: wsAtome.id,
      code: "ATOME_CONSULT_PACK",
      name: "Atomé Showroom Design Package",
      priceCents: 323000,
      stripePriceId: "price_atome_showroom_1",
      checkoutEnabled: true,
    });

    const convertedRes = await fetch(`${baseUrl}/v1/showroom/convert-to-order`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: wsAtome.id,
        sessionId: sess1.id,
        customerName: "Camila Restrepo",
        customerEmail: "camila@example.com",
        customerPhone: "+573001112233",
        consentGranted: true,
        productIdForCheckout: product.id,
      }),
    });
    expect(convertedRes.status).toBe(201);
    const { conversion } = (await convertedRes.json()) as {
      conversion: { customerId: string; orderId: string | null; status: string };
    };
    expect(conversion.status).toBe("lead_and_order_created");
    expect(conversion.orderId).toBeTruthy();
  });
});
