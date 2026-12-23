import { Pool, type PoolClient } from "pg";
import { DatabaseError } from "../errors/app-error.js";
import type {
  DatabaseClient,
  DatabaseHealthCheck,
  QueryExecutor,
  QueryResult,
  SqlParam,
} from "./types.js";

export type DatabaseSslMode = "disable" | "no-verify" | "verify-ca" | "verify-full";

export interface PostgresClientOptions {
  connectionString: string;
  schema?: string;
  maxConnections?: number;
  connectionTimeoutMs?: number;
  healthTimeoutMs?: number;
  sslMode?: DatabaseSslMode | undefined;
  sslCa?: string | undefined;
}

export interface ResolvedDatabaseSsl {
  connectionString: string;
  ssl: false | { rejectUnauthorized: boolean; ca?: string; checkServerIdentity?: () => undefined } | undefined;
}

/**
 * Explicit DB_SSL_MODE wins over DATABASE_URL ssl params: pg-connection-string
 * would otherwise let sslmode in the URL override the Pool ssl object, so
 * ssl* params are stripped only when a mode is explicitly set. Unset mode =
 * URL untouched (back-compat, no silent weakening).
 */
export function resolveDatabaseSsl(
  connectionString: string,
  sslMode?: DatabaseSslMode,
  sslCa?: string,
): ResolvedDatabaseSsl {
  if (sslMode === undefined) {
    return { connectionString, ssl: undefined };
  }
  let stripped = connectionString;
  try {
    const url = new URL(connectionString);
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith("ssl")) url.searchParams.delete(key);
    }
    stripped = url.toString();
  } catch {
    stripped = connectionString;
  }
  const ca = sslCa?.replace(/\\n/g, "\n").trim() || undefined;
  switch (sslMode) {
    case "disable":
      return { connectionString: stripped, ssl: false };
    case "no-verify":
      return { connectionString: stripped, ssl: { rejectUnauthorized: false } };
    case "verify-ca":
      return {
        connectionString: stripped,
        ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}), checkServerIdentity: () => undefined },
      };
    case "verify-full":
      return { connectionString: stripped, ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) } };
  }
}

/** pg returns timestamptz as Date; the shared DB contracts expect ISO strings,
 * matching SQLite. Normalize only top-level Date values, not JSON payloads. */
export function normalizePostgresRows<TRow extends Record<string, unknown>>(rows: TRow[]): TRow[] {
  return rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, value instanceof Date ? value.toISOString() : value])) as TRow);
}

export class PostgresDatabaseClient implements DatabaseClient {
  public readonly engine = "postgres" as const;
  private readonly pool: Pool;
  private readonly defaultHealthTimeoutMs: number;

  public constructor(options: PostgresClientOptions) {
    this.defaultHealthTimeoutMs = options.healthTimeoutMs ?? 2000;
    const schema = options.schema ?? "triapp";
    if (!/^[a-z_][a-z0-9_]*$/.test(schema)) {
      throw new DatabaseError(`Invalid PostgreSQL schema identifier: ${schema}`);
    }
    const resolved = resolveDatabaseSsl(options.connectionString, options.sslMode, options.sslCa);
    this.pool = new Pool({
      connectionString: resolved.connectionString,
      ...(resolved.ssl !== undefined ? { ssl: resolved.ssl } : {}),
      max: options.maxConnections ?? 10,
      connectionTimeoutMillis: options.connectionTimeoutMs ?? 5000,
      options: `-c search_path=${schema}`,
    });
  }

  public async query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = [],
  ): Promise<QueryResult<TRow>> {
    try {
      const result = await this.pool.query<TRow>(sql, [...params]);
      return {
        rows: normalizePostgresRows(result.rows),
        rowCount: result.rowCount ?? result.rows.length,
      };
    } catch (error) {
      throw new DatabaseError("Database query failed", error);
    }
  }

  public async exec(sql: string): Promise<void> {
    try {
      await this.pool.query(sql);
    } catch (error) {
      throw new DatabaseError("Database statement execution failed", error);
    }
  }

  public async withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    let client: PoolClient;
    try {
      client = await this.pool.connect();
    } catch (error) {
      throw new DatabaseError("Failed to acquire database connection for transaction", error);
    }

    const txExecutor: QueryExecutor = {
      query: async <TRow extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly SqlParam[] = [],
      ): Promise<QueryResult<TRow>> => {
        const result = await client.query<TRow>(sql, [...params]);
        return {
          rows: normalizePostgresRows(result.rows),
          rowCount: result.rowCount ?? result.rows.length,
        };
      },
    };

    try {
      await client.query("BEGIN");
      const value = await fn(txExecutor);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Ignore rollback failure so original error propagates
      }
      throw error;
    } finally {
      client.release();
    }
  }

  public async healthCheck(timeoutMs = this.defaultHealthTimeoutMs): Promise<DatabaseHealthCheck> {
    const started = performance.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Database health check timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      });
      await Promise.race([this.pool.query("SELECT 1 AS ok"), timeoutPromise]);
      return {
        status: "up",
        engine: "postgres",
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
      };
    } catch (error) {
      return {
        status: "down",
        engine: "postgres",
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
        reason: error instanceof Error ? error.message : "Database unreachable",
      };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}

export class UnconfiguredDatabaseClient implements DatabaseClient {
  public readonly engine = "none" as const;

  public async query(): Promise<never> {
    throw new DatabaseError("DATABASE_URL is not configured");
  }

  public async exec(): Promise<never> {
    throw new DatabaseError("DATABASE_URL is not configured");
  }

  public async withTransaction(): Promise<never> {
    throw new DatabaseError("DATABASE_URL is not configured");
  }

  public async healthCheck(): Promise<DatabaseHealthCheck> {
    return {
      status: "unconfigured",
      engine: "none",
      reason: "DATABASE_URL is not configured",
    };
  }

  public async close(): Promise<void> {
    // No resources to close
  }
}
