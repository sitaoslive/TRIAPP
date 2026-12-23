import { buildApiApplication } from "./app.js";
import { loadConfig, loadLocalDotEnv } from "./config/env.js";
import { PostgresDatabaseClient, UnconfiguredDatabaseClient } from "./db/postgres.js";
import { closeServerGracefully } from "./http/server.js";
import { createLogger } from "./logging/logger.js";

async function main(): Promise<void> {
  const dotEnvStatus = loadLocalDotEnv(process.env);
  const config = loadConfig(process.env);
  const logger = createLogger(config.LOG_LEVEL);
  if (dotEnvStatus.loadedFile) {
    logger.info("Loaded local .env for development", {
      keysApplied: dotEnvStatus.keysApplied,
    });
  }

  const db =
    config.DATABASE_URL !== undefined
      ? new PostgresDatabaseClient({
          connectionString: config.DATABASE_URL,
          schema: config.DATABASE_SCHEMA,
          maxConnections: config.DATABASE_POOL_MAX,
          connectionTimeoutMs: config.DATABASE_CONNECT_TIMEOUT_MS,
          healthTimeoutMs: config.DATABASE_HEALTH_TIMEOUT_MS,
          sslMode: config.DB_SSL_MODE,
          sslCa: config.DB_SSL_CA,
        })
      : new UnconfiguredDatabaseClient();

  const { server } = buildApiApplication({ config, db, logger });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.PORT, config.HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });

  logger.info("triapp-api listening", {
    host: config.HOST,
    port: config.PORT,
    nodeEnv: config.NODE_ENV,
    dbEngine: db.engine,
    prepaidOnly: config.TRINITY_PREPAID_ONLY,
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info("Shutting down triapp-api", { signal });
    await closeServerGracefully(server, 10000);
    await db.close();
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

void main().catch((error: unknown) => {
  const logger = createLogger("error");
  logger.error("Fatal boot error", { error });
  process.exit(1);
});
