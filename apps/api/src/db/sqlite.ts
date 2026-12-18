import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { DatabaseError } from "../errors/app-error.js";
import type {
  DatabaseClient,
  DatabaseHealthCheck,
  QueryExecutor,
  QueryResult,
  SqlParam,
} from "./types.js";

function translatePostgresPlaceholders(
  sql: string,
  params: readonly SqlParam[],
): { sql: string; values: SQLInputValue[] } {
  const values: SQLInputValue[] = [];
  const translated = sql.replace(/\$(\d+)/g, (_match, indexStr: string) => {
    const idx = Number.parseInt(indexStr, 10) - 1;
    if (idx < 0 || idx >= params.length) {
      throw new DatabaseError(`Missing SQL parameter for placeholder $${indexStr}`);
    }
    const raw = params[idx];
    if (typeof raw === "boolean") {
      values.push(raw ? 1 : 0);
    } else if (raw === undefined) {
      values.push(null);
    } else {
      values.push(raw);
    }
    return "?";
  });
  return { sql: translated, values };
}

export class SqliteDatabaseClient implements DatabaseClient {
  public readonly engine = "sqlite" as const;
  private readonly db: DatabaseSync;
  private closed = false;
  private txQueue: Promise<void> = Promise.resolve();

  public constructor(location = ":memory:") {
    this.db = new DatabaseSync(location);
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  public async query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = [],
  ): Promise<QueryResult<TRow>> {
    if (this.closed) {
      throw new DatabaseError("Database connection is closed");
    }
    try {
      const { sql: translated, values } = translatePostgresPlaceholders(sql, params);
      const trimmed = translated.trim().toUpperCase();
      const stmt = this.db.prepare(translated);

      if (trimmed.startsWith("SELECT") || trimmed.startsWith("WITH") || /\bRETURNING\b/i.test(translated)) {
        const rows = stmt.all(...values) as TRow[];
        return { rows, rowCount: rows.length };
      }

      const info = stmt.run(...values);
      return {
        rows: [],
        rowCount: Number(info.changes),
      };
    } catch (error) {
      if (error instanceof DatabaseError) {
        throw error;
      }
      throw new DatabaseError("SQLite query failed", error);
    }
  }

  public async exec(sql: string): Promise<void> {
    if (this.closed) {
      throw new DatabaseError("Database connection is closed");
    }
    try {
      this.db.exec(sql);
    } catch (error) {
      throw new DatabaseError("SQLite statement execution failed", error);
    }
  }

  public async withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    if (this.closed) {
      throw new DatabaseError("Database connection is closed");
    }

    const previous = this.txQueue;
    let releaseQueue!: () => void;
    this.txQueue = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });

    await previous;
    try {
      if (this.closed) {
        throw new DatabaseError("Database connection is closed");
      }
      this.db.exec("BEGIN IMMEDIATE;");
      try {
        const result = await fn(this);
        this.db.exec("COMMIT;");
        return result;
      } catch (error) {
        try {
          this.db.exec("ROLLBACK;");
        } catch {
          // Ignore rollback errors
        }
        throw error;
      }
    } finally {
      releaseQueue();
    }
  }

  public async healthCheck(): Promise<DatabaseHealthCheck> {
    const started = performance.now();
    if (this.closed) {
      return {
        status: "down",
        engine: "sqlite",
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
        reason: "Database connection is closed",
      };
    }
    try {
      const row = this.db.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
      if (row?.ok !== 1) {
        return {
          status: "down",
          engine: "sqlite",
          latencyMs: Math.round((performance.now() - started) * 100) / 100,
          reason: "Unexpected health check result",
        };
      }
      return {
        status: "up",
        engine: "sqlite",
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
      };
    } catch (error) {
      return {
        status: "down",
        engine: "sqlite",
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
        reason: error instanceof Error ? error.message : "SQLite health check failed",
      };
    }
  }

  public async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
