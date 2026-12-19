import { createHash } from "node:crypto";
import { z } from "zod";
import { ValidationError } from "../errors/app-error.js";
import type { Logger } from "../logging/logger.js";
import type { AuthTokenService } from "../modules/auth/token-service.js";
import type { WorkspaceService } from "../modules/workspaces/workspace-service.js";
import { InferenceCacheEngine } from "../modules/agent-manager/cache-engine.js";
import type { CanonicalModelGateway } from "../modules/providers/model-gateway.js";
import type { NeokensHttpAdapter, OmniRouteHttpAdapter } from "../modules/providers/http-adapters.js";
import { readJsonBody, sendJson, type RouteDefinition } from "./server.js";

const PlanSchema = z.object({
  workspaceId: z.string().min(1),
  tier: z.enum(["auto", "routine", "standard", "reasoning"]).default("auto"),
  taskKind: z.enum(["classification", "summary", "coding", "analysis", "strategy", "general"]).default("general"),
  prompt: z.string().min(1).max(200000),
  maxOutputTokens: z.number().int().min(1).max(65536),
  maxCostCents: z.number().int().min(0).max(500).default(0),
  allowPaidFallback: z.boolean().default(false),
  privacyTier: z.enum(["public","internal"]).default("public"),
}).strict();
const ExecuteSchema = PlanSchema.extend({
  idempotencyKey: z.string().min(1).max(128),
  authorizeExternalProcessing: z.literal(true),
  privacyTier: z.enum(["public", "internal"]),
  cacheable: z.boolean().default(false),
}).strict();
function parse<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.output<T> {
  const result = schema.safeParse(raw);
  if (!result.success) throw new ValidationError("Invalid AI optimizer request");
  return result.data;
}

export function resolveOptimizerTier(tier: z.output<typeof PlanSchema>["tier"], taskKind: z.output<typeof PlanSchema>["taskKind"], prompt: string): "routine" | "standard" | "reasoning" {
  if (tier !== "auto") return tier;
  if (taskKind === "strategy" || taskKind === "analysis") return "reasoning";
  if (taskKind === "classification" || (taskKind === "summary" && Buffer.byteLength(prompt) <= 12000)) return "routine";
  return "standard";
}

export function createOptimizerRoutes(deps: {
  auth: AuthTokenService; workspaces: WorkspaceService; modelGateway: CanonicalModelGateway;
  neokensAdapter: NeokensHttpAdapter; omnirouteAdapter: OmniRouteHttpAdapter; cache: InferenceCacheEngine;
  logger: Logger;
}): RouteDefinition[] {
  return [
    { method: "GET", path: "/v1/ai-optimizer/omniroute/catalogue", handler: async ctx => {
      const principal=deps.auth.authenticateRequest(ctx.req);
      const workspaceId=ctx.url.searchParams.get("workspaceId");
      if(!workspaceId) throw new ValidationError("workspaceId is required");
      await deps.workspaces.assertWorkspaceAccess(workspaceId,principal.userId,"owner");
      const catalogue=await deps.omnirouteAdapter.refreshModels();
      sendJson(ctx.res,200,{catalogue,verifiedModels:deps.omnirouteAdapter.listVerifiedModels()});
    }},
    { method: "GET", path: "/v1/ai-optimizer/neokens/catalogue", handler: async ctx => {
      const principal = deps.auth.authenticateRequest(ctx.req);
      const workspaceId = ctx.url.searchParams.get("workspaceId");
      if (!workspaceId) throw new ValidationError("workspaceId is required");
      await deps.workspaces.assertWorkspaceAccess(workspaceId, principal.userId, "owner");
      const catalogue = await deps.neokensAdapter.refreshModels();
      sendJson(ctx.res, 200, { catalogue, verifiedModels: deps.neokensAdapter.listVerifiedModels() });
    }},
    { method: "POST", path: "/v1/ai-optimizer/plan", handler: async ctx => {
      const principal = deps.auth.authenticateRequest(ctx.req);
      const body = parse(PlanSchema, await readJsonBody(ctx.req));
      await deps.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
      const tier = resolveOptimizerTier(body.tier, body.taskKind, body.prompt);
      const plan = await deps.modelGateway.planOptimized({ ...body, tier, allowFree: body.privacyTier==="public", optimizeOutput: true });
      sendJson(ctx.res, 200, { modelId: plan.model.modelId, provider: plan.adapter.provider,
        tier, estimatedInputTokens: plan.estimatedTokens, outputTokenLimit: plan.outputTokens,
        estimatedCostCents: plan.estimatedCostCents, reservationCeilingCents: plan.model.maxCostCentsPerCall,
        status: "planned_unexecuted" });
    }},
    { method: "POST", path: "/v1/ai-optimizer/execute", handler: async ctx => {
      const principal = deps.auth.authenticateRequest(ctx.req);
      const body = parse(ExecuteSchema, await readJsonBody(ctx.req));
      await deps.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
      const tier = resolveOptimizerTier(body.tier, body.taskKind, body.prompt);
      const plan = await deps.modelGateway.planOptimized({ ...body, tier, allowFree: body.privacyTier==="public", optimizeOutput: true });
      const version = createHash("sha256").update(JSON.stringify(plan.model)).digest("hex");
      const cacheKey = InferenceCacheEngine.buildCacheKey({
        workspaceId: body.workspaceId, actorScope: principal.userId, routeId: plan.model.provider + ":" + plan.model.modelId,
        promptVersion: "optimizer-v1", dependencyVersion: version, privacyTier: body.privacyTier,
        normalizedInput: JSON.stringify([body.prompt, tier, body.maxCostCents, body.allowPaidFallback, plan.outputTokens]),
      });
      // Only explicitly reusable public content can be retained. No semantic prompt matching.
      const useCache = body.cacheable && body.privacyTier === "public";
      const execute = async (): Promise<Record<string, unknown>> => {
        if (useCache) {
          const cached = await deps.cache.get(body.workspaceId, cacheKey, "public");
          if (cached) return { ...cached.response, cacheHit: true, actualCostCents: 0, reservationId: null };
        }
        const result = await deps.modelGateway.execute({
          workspaceId: body.workspaceId, idempotencyKey: body.idempotencyKey, tier,
          prompt: body.prompt, maxOutputTokens: plan.outputTokens, maxCostCents: body.maxCostCents,
          freeFirst: true, allowFree: body.privacyTier==="public", allowPaidFallback: body.allowPaidFallback, optimizeOutput: true, prepaidWalletVerified: false,
        });
        let cacheStored = false;
        let cacheWriteFailed = false;
        if (useCache && result.modelId === plan.model.modelId && result.provider === plan.model.provider) {
          try {
            cacheStored = await deps.cache.put({
              workspaceId: body.workspaceId, cacheKey, routeId: result.provider + ":" + result.modelId, dependencyVersion: version,
              privacyTier: "public", response: { text: result.text, provider: result.provider, modelId: result.modelId },
              tokensSaved: 0, ttlSeconds: 300,
            });
          } catch (error) {
            cacheWriteFailed = true;
            deps.logger.warn("Optimizer execution succeeded but response caching failed", {
              workspaceId: body.workspaceId,
              idempotencyKey: body.idempotencyKey,
              provider: result.provider,
              modelId: result.modelId,
              errorName: error instanceof Error ? error.name : "UnknownError",
            });
          }
        }
        return {
          ...result,
          cacheHit: false,
          cacheStored,
          ...(cacheWriteFailed ? { cacheWriteErrorCode: "CACHE_WRITE_FAILED" } : {}),
        };
      };
      if (useCache) {
        const execution = await deps.cache.coalesce(body.workspaceId, cacheKey, execute);
        sendJson(ctx.res, 200, execution.coalesced ? { ...execution.response, coalesced: true, actualCostCents: 0, reservationId: null } : execution.response);
      } else sendJson(ctx.res, 200, await execute());
    }},
  ];
}
