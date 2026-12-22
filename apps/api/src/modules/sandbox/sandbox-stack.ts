import type { AddressInfo } from "node:net";
import { buildApiApplication, type BuiltApiApplication } from "../../app.js";
import { loadConfig } from "../../config/env.js";
import { applyCoreSchema } from "../../db/schema.js";
import { SqliteDatabaseClient } from "../../db/sqlite.js";
import { createLogger } from "../../logging/logger.js";
import { FakeProviderServer, sandboxFetch } from "./fake-providers.js";

/**
 * Tier-1 sandbox stack: one process, everything synthetic.
 * - DB: fresh in-memory SQLite with the full core schema applied (the same
 *   evidence base as the existing E2E suite). Postgres/RLS parity is proven
 *   by the ephemeral-PG tests and Tier-2 staging; docker-compose.sandbox.yml
 *   at repo root provides ephemeral Postgres on machines with Docker.
 * - API on loopback ephemeral port, ENV=test, outbound/social/trading hard
 *   off, prepaid-only USD 5/day cap, deterministic seed ids.
 * - Fake providers on loopback; egress guard blocks real provider hosts.
 */
export const SANDBOX_SEED = {
  ownerUserId: "sandbox-owner",
  outsiderUserId: "sandbox-outsider",
  workspaceSlug: "sandbox-hq",
  workspaceName: "Sandbox HQ (synthetic)",
  secondWorkspaceSlug: "sandbox-second-business",
  deterministicNowIso: "2026-12-22T15:00:00.000Z",
} as const;

export interface SandboxStack {
  baseUrl: string;
  fakes: FakeProviderServer;
  app: BuiltApiApplication;
  db: SqliteDatabaseClient;
  fetch: typeof fetch;
  ownerToken: string;
  outsiderToken: string;
  workspaceId: string;
  secondWorkspaceId: string;
  stop(): Promise<void>;
}

export async function startSandboxStack(): Promise<SandboxStack> {
  const db = new SqliteDatabaseClient(":memory:");
  await applyCoreSchema(db);
  const config = loadConfig({
    NODE_ENV: "test",
    PORT: "0",
    LOG_LEVEL: "error",
    TRINITY_AUTH_TOKEN_SECRET: "sandbox-only-secret-not-a-real-credential-0123456789",
    TRINITY_PREPAID_ONLY: "true",
    TRINITY_MAX_DAILY_BUDGET_CENTS: "500",
    TRINITY_OUTBOUND_ENABLED: "false",
    SELLBIRD_OUTBOUND_ENABLED: "false",
    ACA_OUTBOUND_ENABLED: "false",
  } as NodeJS.ProcessEnv);
  const app = buildApiApplication({ config, db, logger: createLogger("error", () => {}) });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const fakes = new FakeProviderServer();
  await fakes.start();
  const guardedFetch = sandboxFetch([baseUrl, fakes.baseUrl]);
  const ownerToken = app.services.auth.signToken(SANDBOX_SEED.ownerUserId);
  const outsiderToken = app.services.auth.signToken(SANDBOX_SEED.outsiderUserId);

  async function createWorkspace(slug: string, name: string): Promise<string> {
    const res = await guardedFetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ slug, name }),
    });
    if (res.status !== 201) throw new Error(`sandbox seed workspace ${slug} failed: ${res.status}`);
    return ((await res.json()) as { workspace: { id: string } }).workspace.id;
  }
  const workspaceId = await createWorkspace(SANDBOX_SEED.workspaceSlug, SANDBOX_SEED.workspaceName);
  const secondWorkspaceId = await createWorkspace(SANDBOX_SEED.secondWorkspaceSlug, "Sandbox Second Business (synthetic)");

  return {
    baseUrl, fakes, app, db, fetch: guardedFetch,
    ownerToken, outsiderToken, workspaceId, secondWorkspaceId,
    async stop() {
      await fakes.stop();
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    },
  };
}

export const SANDBOX_SCENARIOS = [
  { id: "SB-A", name: "commercial journey discover→validate→product→funnel→lead→checkout→entitlement→delivery→refund→reconcile→scorecard", tier: 1 },
  { id: "SB-B", name: "GHL roundtrip create/read-after-write/pipeline/attribution + cross-business denial", tier: 1 },
  { id: "SB-C", name: "agent fabric mission→lease/heartbeat/retry/DLQ→SENTINEL→approval→emergency halt read-back", tier: 1 },
  { id: "SB-D", name: "frontend T-01..T-18 against sandbox API (physical items Blocked NC-02)", tier: 1 },
  { id: "SB-E", name: "failure drills 429/500/timeout/duplicate webhook/idempotency/worker crash/backup-restore/rollback", tier: 1 },
  { id: "SB-F", name: "security cross-workspace/auth expiry/egress block/permission boundaries", tier: 1 },
  { id: "SB-G", name: "Tier-2 staging commissioning with real test-mode accounts", tier: 2 },
] as const;
