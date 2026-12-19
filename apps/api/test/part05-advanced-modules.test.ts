import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";
import { SemanticCacheEngine } from "../src/modules/agent-manager/semantic-cache.js";
import { NeokensHttpAdapter, OmniRouteHttpAdapter } from "../src/modules/providers/http-adapters.js";

const TEST_SECRET = "test-secret-for-trinity-rebirth-part05-advanced-32chars";

async function startLocalServer(
  handler: Parameters<typeof createServer>[0],
): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

describe("Part 05 Advanced Modules — HTTP Adapters, L2 Semantic Cache & Slash Commands", () => {
  const openServers: Server[] = [];
  const openDbs: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    for (const s of openServers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) {
      await db.close();
    }
  });

  it("OmniRouteHttpAdapter & NeokensHttpAdapter fail closed when unconfigured and execute real HTTP when configured", async () => {
    // 1. Fail closed when unconfigured
    const unconfiguredOmni = new OmniRouteHttpAdapter({});
    expect(unconfiguredOmni.isConfigured()).toBe(false);
    expect((await unconfiguredOmni.healthCheck()).healthy).toBe(false);
    await expect(
      unconfiguredOmni.invoke({
        modelId: "trinity-free-fast",
        prompt: "hi",
        maxOutputTokens: 32,
        idempotencyKey: "k1",
      }),
    ).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });

    const unconfiguredNeokens = new NeokensHttpAdapter({});
    expect(unconfiguredNeokens.isConfigured()).toBe(false);
    await expect(
      unconfiguredNeokens.invoke({
        modelId: "claude-sonnet",
        prompt: "plan",
        maxOutputTokens: 64,
        idempotencyKey: "k2",
      }),
    ).rejects.toMatchObject({ code: "TRANSPORT_UNCONFIGURED" });

    // 2. Real local HTTP server verifying OmniRoute OpenAI-compatible + Neokens Anthropic Messages API
    let receivedIdempotencyKey: string | undefined;
    let receivedPromptCacheControl = false;

    const { server, baseUrl } = await startLocalServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const bodyText = Buffer.concat(chunks).toString("utf8");
        const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};

        if (req.method === "GET" && req.url === "/v1/models") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: [{ id: "trinity-free-fast" }, { id: "claude-sonnet-4" }] }));
          return;
        }
        if (req.method === "POST" && req.url === "/v1/chat/completions") {
          receivedIdempotencyKey = req.headers["idempotency-key"] as string | undefined;
          if (body.model === "rate-limit-test") {
            res.writeHead(429, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "quota exceeded" }));
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/json",
            "x-omniroute-cost-cents": "0",
          });
          res.end(
            JSON.stringify({
              id: "chatcmpl_real_1",
              choices: [{ message: { content: "OmniRoute verified response" } }],
              usage: {
                prompt_tokens: 120,
                completion_tokens: 45,
                prompt_tokens_details: { cached_tokens: 80 },
              },
            }),
          );
          return;
        }
        if (req.method === "POST" && req.url === "/v1/embeddings") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: [{ embedding: [0.5, 0.5, 0.5, 0.5] }] }));
          return;
        }
        if (req.method === "POST" && req.url === "/v1/messages") {
          const sys = body.system as Array<{ cache_control?: { type?: string } }> | undefined;
          receivedPromptCacheControl = sys?.[0]?.cache_control?.type === "ephemeral";
          res.writeHead(200, {
            "Content-Type": "application/json",
            "x-neokens-cost-cents": "4",
          });
          res.end(
            JSON.stringify({
              id: "msg_neokens_1",
              content: [{ type: "text", text: "Strategic Claude plan verified" }],
              usage: {
                input_tokens: 400,
                output_tokens: 150,
                cache_read_input_tokens: 300,
                cache_creation_input_tokens: 0,
              },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    openServers.push(server);

    const omni = new OmniRouteHttpAdapter({
      baseUrl: `${baseUrl}/v1`,
      apiKey: "omni-test-key",
    });
    expect(omni.isConfigured()).toBe(true);
    expect((await omni.healthCheck()).healthy).toBe(true);
    expect(await omni.discoverModels()).toEqual(["trinity-free-fast", "claude-sonnet-4"]);

    const omniRes = await omni.invoke({
      modelId: "trinity-free-fast",
      prompt: "Summarize workspace status",
      maxOutputTokens: 100,
      idempotencyKey: "idem-omni-1",
    });
    expect(receivedIdempotencyKey).toBe("idem-omni-1");
    expect(omniRes.text).toBe("OmniRoute verified response");
    expect(omniRes.actualCostCents).toBe(0);
    expect(omniRes.usage.cachedReadTokens).toBe(80);

    const vec = await omni.embed("luxury jewelry launch");
    expect(vec).toEqual([0.5, 0.5, 0.5, 0.5]);

    await expect(
      omni.invoke({
        modelId: "rate-limit-test",
        prompt: "trigger 429",
        maxOutputTokens: 16,
        idempotencyKey: "idem-429",
      }),
    ).rejects.toMatchObject({ statusCode: 429 });

    const neokens = new NeokensHttpAdapter({
      baseUrl: `${baseUrl}/v1`,
      apiKey: "neokens-test-key",
      protocol: "anthropic",
    });
    const neoRes = await neokens.invoke({
      modelId: "claude-sonnet-4",
      systemPrompt: "APEX Executive Constitution",
      enablePromptCache: true,
      prompt: "Create Q1 commercial roadmap",
      maxOutputTokens: 500,
      idempotencyKey: "idem-neo-1",
    });
    expect(receivedPromptCacheControl).toBe(true);
    expect(neoRes.text).toBe("Strategic Claude plan verified");
    expect(neoRes.actualCostCents).toBe(4);
    expect(neoRes.usage.cachedReadTokens).toBe(300);
  });

  it("L2 Semantic Cache enforces similarity threshold, workspace isolation, confidential bypass, and knowledge-pack invalidation", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });

    const wsA = (await app.services.workspaces.createWorkspace({
      slug: "ws-sem-a",
      name: "Workspace A",
      ownerUserId: "owner-1",
    })).workspace;
    const wsB = (await app.services.workspaces.createWorkspace({
      slug: "ws-sem-b",
      name: "Workspace B",
      ownerUserId: "owner-1",
    })).workspace;

    // 1. Confidential payloads must never be cached
    const confId = await app.services.agentManager.semanticCache.put({
      workspaceId: wsA.id,
      routeId: "trinity-free-general",
      promptVersion: "v1",
      dependencyVersion: "v1",
      privacyTier: "confidential",
      normalizedInput: "owner private tax documents",
      response: { text: "secret" },
      tokensSaved: 500,
    });
    expect(confId).toBeNull();

    // 2. Store public semantic entry with deterministic embedding
    const storedId = await app.services.agentManager.semanticCache.put({
      workspaceId: wsA.id,
      routeId: "trinity-free-general",
      promptVersion: "v1",
      dependencyVersion: "v1",
      privacyTier: "public",
      normalizedInput: "write luxury jewelry Instagram carousel hook for summer launch",
      response: { text: "Verified L2 semantic response" },
      tokensSaved: 420,
    });
    expect(storedId).toBeTruthy();

    // 3. Closely paraphrased query hits via selectRoute Level 3b (0 cents)
    const decision = await app.services.agentManager.selectRoute({
      requestId: "req-sem-1",
      workspaceId: wsA.id,
      actorUserId: "owner-1",
      agentId: "agent:apex",
      operatingMode: "FREE_ONLY",
      requestedCapability: "copywriting",
      routeCombo: "trinity-free-general",
      privacyTier: "public",
      maxCostCents: 0,
      normalizedInput: "write luxury jewelry Instagram carousel hook for summer launch!",
      enableSemanticCache: true,
      semanticMinSimilarity: 0.9,
      promptVersion: "v1",
      dependencyVersion: "v1",
    });
    expect(decision.cacheHit).toBe(true);
    expect(decision.selectedModelId).toBe("cache:semantic");
    expect(decision.estimatedCostCents).toBe(0);
    expect(decision.cachedResponse).toEqual({ text: "Verified L2 semantic response" });

    // 4. Unrelated query misses
    const miss = await app.services.agentManager.semanticCache.lookup({
      workspaceId: wsA.id,
      routeId: "trinity-free-general",
      promptVersion: "v1",
      dependencyVersion: "v1",
      privacyTier: "public",
      normalizedInput: "postgresql vacuum analyze btree index bloat",
      minSimilarity: 0.9,
    });
    expect(miss).toBeNull();

    // 5. Cross-workspace isolation: Workspace B cannot read Workspace A's semantic entry
    const crossWs = await app.services.agentManager.semanticCache.lookup({
      workspaceId: wsB.id,
      routeId: "trinity-free-general",
      promptVersion: "v1",
      dependencyVersion: "v1",
      privacyTier: "public",
      normalizedInput: "write luxury jewelry Instagram carousel hook for summer launch",
      minSimilarity: 0.85,
    });
    expect(crossWs).toBeNull();

    // 6. Updating a knowledge pack automatically invalidates L2 semantic cache
    await app.services.agentManager.registerKnowledgePack({
      packId: "brand-bible",
      version: "v2",
      workspaceId: wsA.id,
      actorUserId: "owner-1",
      domain: "creative",
      content: { tone: "editorial" },
      privacyTier: "internal",
    });
    const afterInvalidation = await app.services.agentManager.semanticCache.lookup({
      workspaceId: wsA.id,
      routeId: "trinity-free-general",
      promptVersion: "v1",
      dependencyVersion: "v1",
      privacyTier: "public",
      normalizedInput: "write luxury jewelry Instagram carousel hook for summer launch",
      minSimilarity: 0.85,
    });
    expect(afterInvalidation).toBeNull();

    // 7. Cosine similarity math sanity
    const v1 = SemanticCacheEngine.embedTextDeterministically("trinity apex omni");
    const v2 = SemanticCacheEngine.embedTextDeterministically("trinity apex omni");
    expect(SemanticCacheEngine.cosineSimilarity(v1, v2)).toBeCloseTo(1.0, 5);
  });

  it("Deterministic Part 05 Section 73 Slash Commands & HTTP endpoints work end-to-end at $0 marginal cost", async () => {
    const db = new SqliteDatabaseClient(":memory:");
    openDbs.push(db);
    await applyCoreSchema(db);

    const app = buildApiApplication({
      config: loadConfig({ NODE_ENV: "test", TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET }),
      db,
      logger: createLogger("error"),
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    openServers.push(app.server);
    const { port } = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const token = app.services.auth.signToken("owner-1");
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "ws-slash", name: "Slash Command HQ" }),
    });
    const wsJson = (await wsRes.json()) as { workspace: { id: string } };
    const workspaceId = wsJson.workspace.id;

    // 1. Catalog listing
    const listRes = await fetch(`${baseUrl}/v1/agent-manager/slash-commands`, { headers });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { commands: Array<{ command: string }> };
    expect(listJson.commands.length).toBe(8);

    // 2. Direct /video-plan verifies fal.ai forbidden and ltx_direct
    const videoRes = await fetch(`${baseUrl}/v1/agent-manager/slash-commands/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, command: "/video-plan Luxury watch 12s launch spot" }),
    });
    expect(videoRes.status).toBe(200);
    const videoJson = (await videoRes.json()) as {
      result: { marginalCostCents: number; data: { videoProvider: string; forbiddenProviders: string[] } };
    };
    expect(videoJson.result.marginalCostCents).toBe(0);
    expect(videoJson.result.data.videoProvider).toBe("ltx_direct");
    expect(videoJson.result.data.forbiddenProviders).toContain("fal.ai");

    // 3. /cost-audit & /provider-health routed via /v1/jarvis/command
    const auditRes = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceId, command: "/cost-audit" }),
    });
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as {
      result: { intent: string; executedDeterministically: boolean };
    };
    expect(auditJson.result.intent).toBe("SLASH_COMMAND");
    expect(auditJson.result.executedDeterministically).toBe(true);

    // 4. Provider health endpoint reports honest unconfigured state
    const healthRes = await fetch(`${baseUrl}/v1/agent-manager/providers/health`, { headers });
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      providers: { omniroute: { configured: boolean; healthy: boolean }; neokens: { configured: boolean } };
    };
    expect(healthJson.providers.omniroute.configured).toBe(false);
    expect(healthJson.providers.omniroute.healthy).toBe(false);
    expect(healthJson.providers.neokens.configured).toBe(false);

    // 5. HTTP Semantic Cache put + lookup + invalidation
    const putRes = await fetch(`${baseUrl}/v1/agent-manager/semantic-cache/put`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        routeId: "trinity-free-fast",
        privacyTier: "public",
        normalizedInput: "create skincare serum launch carousel",
        response: { slides: 5 },
        tokensSaved: 300,
      }),
    });
    expect(putRes.status).toBe(201);

    const lookupRes = await fetch(`${baseUrl}/v1/agent-manager/semantic-cache/lookup`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        routeId: "trinity-free-fast",
        privacyTier: "public",
        normalizedInput: "create skincare serum launch carousel",
        minSimilarity: 0.92,
      }),
    });
    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as { hit: boolean; result: { similarity: number } };
    expect(lookupJson.hit).toBe(true);
    expect(lookupJson.result.similarity).toBeGreaterThanOrEqual(0.99);
  });
});
