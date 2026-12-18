import type { Server } from "node:http";
import type { AppConfig } from "./config/env.js";
import type { DatabaseClient } from "./db/types.js";
import { createCoreRoutes } from "./http/routes.js";
import { createApiServer } from "./http/server.js";
import type { Logger } from "./logging/logger.js";
import { AuthTokenService } from "./modules/auth/token-service.js";
import { EmergencyControlsService } from "./modules/control/emergency-controls.js";
import { EventOutboxService } from "./modules/events/outbox-service.js";
import { FinancialGovernor } from "./modules/financial/financial-governor.js";
import { HermesRouter, type HermesTransportAdapter } from "./modules/hermes/hermes-router.js";
import { NexusOrchestrator } from "./modules/nexus/nexus-orchestrator.js";
import { ToolGateway } from "./modules/tools/tool-gateway.js";
import { WorkspaceService } from "./modules/workspaces/workspace-service.js";

export interface BuiltApiApplication {
  server: Server;
  services: {
    auth: AuthTokenService;
    workspaces: WorkspaceService;
    financial: FinancialGovernor;
    outbox: EventOutboxService;
    nexus: NexusOrchestrator;
    hermes: HermesRouter;
    emergency: EmergencyControlsService;
    toolGateway: ToolGateway;
  };
}

export function buildApiApplication(deps: {
  config: AppConfig;
  db: DatabaseClient;
  logger: Logger;
  transports?: readonly HermesTransportAdapter[];
}): BuiltApiApplication {
  const auth = new AuthTokenService({
    secret: deps.config.TRINITY_AUTH_TOKEN_SECRET,
    issuer: deps.config.TRINITY_AUTH_ISSUER,
    audience: deps.config.TRINITY_AUTH_AUDIENCE,
  });
  const workspaces = new WorkspaceService(deps.db);
  const financial = new FinancialGovernor(deps.db, deps.config.TRINITY_PREPAID_ONLY);
  const outbox = new EventOutboxService(deps.db);
  const nexus = new NexusOrchestrator(deps.db, financial, outbox);
  const hermes = new HermesRouter(
    deps.db,
    deps.transports ? { transports: deps.transports } : undefined,
  );
  const emergency = new EmergencyControlsService(deps.db);
  const toolGateway = new ToolGateway({ workspaces, financial, emergency });

  const routes = createCoreRoutes({
    auth,
    workspaces,
    financial,
    nexus,
    hermes,
    emergency,
  });

  const server = createApiServer({
    config: deps.config,
    db: deps.db,
    logger: deps.logger,
    routes,
  });

  return {
    server,
    services: {
      auth,
      workspaces,
      financial,
      outbox,
      nexus,
      hermes,
      emergency,
      toolGateway,
    },
  };
}
