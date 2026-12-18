export type SqlParam = string | number | boolean | null | Uint8Array;

export interface QueryResult<TRow extends Record<string, unknown> = Record<string, unknown>> {
  rows: TRow[];
  rowCount: number;
}

export interface DatabaseHealthCheck {
  status: "up" | "down" | "unconfigured";
  engine: "postgres" | "sqlite" | "none";
  latencyMs?: number;
  reason?: string;
}

export interface QueryExecutor {
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[],
  ): Promise<QueryResult<TRow>>;
}

export interface DatabaseClient extends QueryExecutor {
  readonly engine: "postgres" | "sqlite" | "none";
  exec(sql: string): Promise<void>;
  withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T>;
  healthCheck(timeoutMs?: number): Promise<DatabaseHealthCheck>;
  close(): Promise<void>;
}
