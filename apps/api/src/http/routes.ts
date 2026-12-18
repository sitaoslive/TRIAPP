import { z } from "zod";
import {
  EmergencyControlScopeSchema,
  HermesChannelSchema,
} from "@triapp/contracts";
import { ValidationError } from "../errors/app-error.js";
import type { AuthTokenService } from "../modules/auth/token-service.js";
import type { EmergencyControlsService } from "../modules/control/emergency-controls.js";
import type { FinancialGovernor } from "../modules/financial/financial-governor.js";
import type { HermesRouter } from "../modules/hermes/hermes-router.js";
import type { NexusOrchestrator } from "../modules/nexus/nexus-orchestrator.js";
import type { WorkspaceService } from "../modules/workspaces/workspace-service.js";
import { readJsonBody, sendJson, type RouteDefinition } from "./server.js";

const CreateWorkspaceBodySchema = z
  .object({
    slug: z.string().min(3).max(64),
    name: z.string().min(1).max(120),
  })
  .strict();

const SetBudgetPolicyBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    prepaidOnly: z.boolean().default(true),
    dailyCapCents: z.number().int().nonnegative(),
    weeklyCapCents: z.number().int().nonnegative(),
    monthlyCapCents: z.number().int().nonnegative(),
  })
  .strict();

const SubmitJobBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    jobType: z.string().min(1),
    idempotencyKey: z.string().min(1),
    payload: z.record(z.string(), z.unknown()).default({}),
    estimatedCostCents: z.number().int().nonnegative().default(0),
    provider: z.string().min(1).optional(),
    prepaidWalletVerified: z.boolean().default(false),
  })
  .strict();

const LeaseJobBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    workerId: z.string().min(1),
    leaseSeconds: z.number().int().min(5).max(3600).default(60),
  })
  .strict();

const HeartbeatBodySchema = z
  .object({
    workerId: z.string().min(1),
    workspaceId: z.string().min(1),
    status: z.enum(["healthy", "degraded", "draining"]),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const HermesDispatchBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    channel: HermesChannelSchema,
    recipient: z.string().min(1),
    subject: z.string().optional(),
    body: z.string().min(1),
    respectQuietHours: z.boolean().default(true),
  })
  .strict();

const EmergencyControlBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    scopeType: EmergencyControlScopeSchema,
    scopeId: z.string().min(1),
    halted: z.boolean(),
    reason: z.string().min(1),
  })
  .strict();

function parseBody<TOutput>(schema: z.ZodType<TOutput, z.ZodTypeDef, unknown>, raw: unknown): TOutput {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body validation failed", {
      issues: parsed.error.issues.map((i) => `${i.path.join(".") || "_root"}: ${i.message}`),
    });
  }
  return parsed.data;
}

export interface CoreRouteServices {
  auth: AuthTokenService;
  workspaces: WorkspaceService;
  financial: FinancialGovernor;
  nexus: NexusOrchestrator;
  hermes: HermesRouter;
  emergency: EmergencyControlsService;
}

export function createCoreRoutes(services: CoreRouteServices): RouteDefinition[] {
  return [
    {
      method: "POST",
      path: "/v1/workspaces",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(CreateWorkspaceBodySchema, await readJsonBody(ctx.req));
        const created = await services.workspaces.createWorkspace({
          slug: body.slug,
          name: body.name,
          ownerUserId: principal.userId,
        });
        sendJson(ctx.res, 201, created);
      },
    },
    {
      method: "GET",
      path: "/v1/workspaces",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const list = await services.workspaces.listWorkspacesForUser(principal.userId);
        sendJson(ctx.res, 200, { workspaces: list });
      },
    },
    {
      method: "POST",
      path: "/v1/financial/policies",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SetBudgetPolicyBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const policy = await services.financial.setPolicy(body);
        sendJson(ctx.res, 200, { policy });
      },
    },
    {
      method: "POST",
      path: "/v1/nexus/jobs",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(SubmitJobBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        if (body.estimatedCostCents > 0) {
          await services.emergency.assertNotHalted([
            { scopeType: "global_paid_execution", scopeId: "global" },
            { scopeType: "workspace", scopeId: body.workspaceId },
          ]);
        }
        const job = await services.nexus.submitJob({
          workspaceId: body.workspaceId,
          jobType: body.jobType,
          idempotencyKey: body.idempotencyKey,
          payload: body.payload,
          estimatedCostCents: body.estimatedCostCents,
          ...(body.provider !== undefined ? { provider: body.provider } : {}),
          prepaidWalletVerified: body.prepaidWalletVerified,
        });
        sendJson(ctx.res, 201, { job });
      },
    },
    {
      method: "POST",
      path: "/v1/nexus/jobs/lease",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(LeaseJobBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const job = await services.nexus.leaseNextJob(
          body.workspaceId,
          body.workerId,
          body.leaseSeconds,
        );
        sendJson(ctx.res, 200, { job });
      },
    },
    {
      method: "POST",
      path: "/v1/nexus/heartbeats",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(HeartbeatBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        const heartbeat = await services.nexus.recordHeartbeat({
          workerId: body.workerId,
          workspaceId: body.workspaceId,
          status: body.status,
          metadata: body.metadata,
        });
        sendJson(ctx.res, 200, { heartbeat });
      },
    },
    {
      method: "POST",
      path: "/v1/hermes/dispatches",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(HermesDispatchBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "admin");
        await services.emergency.assertNotHalted([
          { scopeType: "global_external_comms", scopeId: "global" },
          { scopeType: "workspace", scopeId: body.workspaceId },
        ]);
        const record = await services.hermes.dispatch({
          workspaceId: body.workspaceId,
          idempotencyKey: body.idempotencyKey,
          channel: body.channel,
          recipient: body.recipient,
          ...(body.subject !== undefined ? { subject: body.subject } : {}),
          body: body.body,
          respectQuietHours: body.respectQuietHours,
        });
        sendJson(ctx.res, 201, { dispatch: record });
      },
    },
    {
      method: "POST",
      path: "/v1/controls/emergency",
      handler: async (ctx) => {
        const principal = services.auth.authenticateRequest(ctx.req);
        const body = parseBody(EmergencyControlBodySchema, await readJsonBody(ctx.req));
        await services.workspaces.assertWorkspaceAccess(body.workspaceId, principal.userId, "owner");
        const control = await services.emergency.setControl({
          scopeType: body.scopeType,
          scopeId: body.scopeId,
          halted: body.halted,
          reason: body.reason,
          updatedBy: principal.userId,
        });
        sendJson(ctx.res, 200, { control });
      },
    },
  ];
}
