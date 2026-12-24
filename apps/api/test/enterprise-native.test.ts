import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PostgresDatabaseClient } from "../src/db/postgres.js";
import type { DatabaseClient } from "../src/db/types.js";
import {
  createEnterpriseNativeRoutes,
  EnterpriseNativeService,
} from "../src/modules/enterprise-native/enterprise-native.js";

/**
 * Stage 4 native enterprise integration tests.
 * SQLite always; real PostgreSQL when TEST_DATABASE_URL is set
 * (isolated test database only — tables are enterprise_-prefixed and
 * dropped by the suite). No production data, no external effects.
 */

const TOKEN = "test-service-token-enterprise-native";

function suite(name: string, makeDb: () => DatabaseClient): void {
  describe(name, () => {
    let db: DatabaseClient;
    let svc: EnterpriseNativeService;

    beforeAll(async () => {
      db = makeDb();
      svc = new EnterpriseNativeService(db, { bootstrapToken: TOKEN });
      await svc.ensureSchema();
      if (db.engine === "postgres") {
        await db.exec(`TRUNCATE enterprise_mission_events, enterprise_missions,
          enterprise_requirements, enterprise_approvals, enterprise_inbox,
          enterprise_outbox, enterprise_ledger, enterprise_learning`);
      }
    });
    afterAll(async () => { await db.close(); });

    it("requirement -> persistent mission, dependency gate, computed dashboard", async () => {
      await svc.upsertRequirement({ id: "REQ-DEP", business: "trinity", type: "functional",
        title: "dependency", source: "test", status: "discovered" });
      await svc.upsertRequirement({ id: "REQ-MAIN", business: "trinity", type: "functional",
        title: "main", source: "test", status: "discovered", dependencies: ["REQ-DEP"] });
      await expect(svc.ensureMissionForRequirement("REQ-MAIN"))
        .rejects.toThrow(/broken dependency/);
      await svc.upsertRequirement({ id: "REQ-DEP", business: "trinity", type: "functional",
        title: "dependency", source: "test", status: "deployed" });
      const mission = await svc.ensureMissionForRequirement("REQ-MAIN");
      expect(mission?.requirement_id).toBe("REQ-MAIN");
      const again = await svc.ensureMissionForRequirement("REQ-MAIN");
      expect(again?.id).toBe(mission?.id);
      expect(again?.duplicate).toBe(true);
      const dash = await svc.dashboard();
      expect(dash.total).toBe(2);
      expect(dash.byStatus.deployed).toBe(1);
    });

    it("duplicate mission submission deduplicates by idempotency key", async () => {
      const a = await svc.createMission({ idempotencyKey: "dup-1", business: "trinity",
        title: "Evaluate strongest executable commercial opportunity", budgetCents: 100 });
      const b = await svc.createMission({ idempotencyKey: "dup-1", business: "trinity",
        title: "Evaluate strongest executable commercial opportunity", budgetCents: 100 });
      expect(b.id).toBe(a.id);
      expect(b.duplicate).toBe(true);
    });

    it("two workers claim: exactly one wins the same mission", async () => {
      const [c1, c2] = await Promise.all([svc.claim("worker-a", 60), svc.claim("worker-b", 60)]);
      const claimed = [c1, c2].filter(Boolean);
      const ids = claimed.map((c) => String(c?.id));
      expect(new Set(ids).size).toBe(ids.length); // never the same mission twice
      expect(claimed.length).toBeGreaterThanOrEqual(1);
    });

    it("lease expiry recovery + stale fence rejected + budget fail-closed", async () => {
      const m = await svc.createMission({ idempotencyKey: "lease-1", business: "trinity",
        title: "lease recovery", priority: 99, budgetCents: 50 });
      const first = await svc.claim("worker-dead", 0); // expires immediately
      expect(first?.id).toBe(m.id);
      await new Promise((r) => setTimeout(r, 20));
      const recovered = await svc.claim("worker-live", 60);
      expect(recovered?.id).toBe(m.id);
      expect(Number(recovered?.fence)).toBeGreaterThan(Number(first?.fence));
      await expect(svc.complete(String(m.id), "worker-dead", Number(first?.fence), {}))
        .rejects.toThrow(/stale worker|lease expired/);
      await expect(svc.spend(String(m.id), "worker-live", Number(recovered?.fence), 51))
        .rejects.toThrow(/budget exhausted/);
      await svc.checkpoint(String(m.id), "worker-live", Number(recovered?.fence), "halfway");
      await svc.complete(String(m.id), "worker-live", Number(recovered?.fence),
        { recommendation: "studio-first", costCents: 0 });
      const done = await svc.mission(String(m.id));
      expect(done?.status).toBe("completed");
    });

    it("retry -> dead letter -> resume; cancel fences the worker", async () => {
      const m = await svc.createMission({ idempotencyKey: "dlq-1", business: "trinity",
        title: "dlq", priority: 98, maxAttempts: 1 });
      const c = await svc.claim("w1", 60);
      expect(c?.id).toBe(m.id);
      expect(await svc.fail(String(m.id), "w1", Number(c?.fence), "boom")).toBe("dead_letter");
      await svc.resume(String(m.id));
      const c2 = await svc.claim("w2", 60);
      await svc.cancel(String(m.id));
      await expect(svc.complete(String(m.id), "w2", Number(c2?.fence), {}))
        .rejects.toThrow(/stale worker/);
    });

    it("approval exact-action binding, cross-business, expiry, replay", async () => {
      const action = { kind: "publish", batch: "B1" };
      const id = await svc.createApproval("trinity", action, 3600);
      await expect(svc.consumeApproval(id, "petwise", action))
        .rejects.toThrow(/does not bind/);
      await expect(svc.consumeApproval(id, "trinity", { kind: "publish", batch: "B2" }))
        .rejects.toThrow(/does not bind/);
      await svc.consumeApproval(id, "trinity", action);
      await expect(svc.consumeApproval(id, "trinity", action))
        .rejects.toThrow(/replay/);
      const expired = await svc.createApproval("trinity", action, -1);
      await expect(svc.consumeApproval(expired, "trinity", action))
        .rejects.toThrow(/expired/);
    });

    it("duplicate webhook inbox + outbox uncertain -> reconcile", async () => {
      expect((await svc.inboxEvent("stripe", "evt-1", { amount: 1300 })).duplicate).toBe(false);
      expect((await svc.inboxEvent("stripe", "evt-1", { amount: 1300 })).duplicate).toBe(true);
      const out = await svc.outboxEnqueue("effect-1", "trinity", { kind: "grant", tier: "to-start" });
      const dup = await svc.outboxEnqueue("effect-1", "trinity", { kind: "grant", tier: "to-start" });
      expect(dup.duplicate).toBe(true);
      expect(await svc.outboxResolve(String(out.id), "uncertain")).toBe("uncertain");
      expect(await svc.outboxResolve(String(out.id), "reconciled_sent", { providerId: "x" }))
        .toBe("sent");
    });

    it("synthetic ledger never counts as real revenue; learning recall", async () => {
      await svc.ledgerPost("syn-1", "trinity", "sale", 6100, true);
      await svc.ledgerPost("syn-1", "trinity", "sale", 6100, true);
      const money = await svc.money("trinity");
      expect(money.realCents).toBe(0);
      expect(money.syntheticCentsExcluded).toBe(6100);
      await svc.learn("templated-commands", "9 templates x 12 titles",
        "author each command", "REG-004");
      expect((await svc.recall("templated")).length).toBe(1);
    });

    it("bridge auth: unauthorized, scope, cross-business; Jarvis reads persisted rows", async () => {
      await expect(svc.dispatch("wrong-token", "state", { business: "trinity" }))
        .rejects.toThrow(/unauthorized/);
      await svc.addPrincipal("reader-token", ["read"], ["trinity"]);
      await expect(svc.dispatch("reader-token", "mission.create",
        { business: "trinity", idempotency_key: "x", title: "x" }))
        .rejects.toThrow(/missing scope/);
      await expect(svc.dispatch("reader-token", "state", { business: "petwise" }))
        .rejects.toThrow(/cross-business/);
      const today = await svc.dispatch(TOKEN, "jarvis.today", { business: "trinity" }) as
        { production: string; missionsByStatus: Record<string, number> };
      expect(today.production).toBe("NO-GO");
      expect(today.missionsByStatus.completed).toBeGreaterThanOrEqual(1);
      const missions = await svc.dispatch(TOKEN, "jarvis.missions", {}) as unknown[];
      expect(missions.length).toBeGreaterThanOrEqual(3);
    });

    it("authenticated HTTP endpoints: mission create -> Jarvis progress trace", async () => {
      const routes = createEnterpriseNativeRoutes(svc);
      const server: Server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const route = routes.find((r) => r.method === req.method && r.path === url.pathname);
        if (!route) { res.statusCode = 404; res.end("{}"); return; }
        void route.handler({ req, res, url });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      try {
        const unauth = await fetch(`http://127.0.0.1:${port}/v1/enterprise/jarvis/today?business=trinity`);
        expect(unauth.status).toBe(401);
        const created = await fetch(`http://127.0.0.1:${port}/v1/enterprise/missions`, {
          method: "POST",
          headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
          body: JSON.stringify({ idempotency_key: "http-mission-1", business: "trinity",
            title: "MUSE persistent mission via HTTP", budget_cents: 0 }),
        });
        expect(created.status).toBe(200);
        const createdBody = await created.json() as { ok: boolean; result: { id: string } };
        expect(createdBody.ok).toBe(true);
        const jarvis = await fetch(`http://127.0.0.1:${port}/v1/enterprise/jarvis/missions`, {
          headers: { authorization: `Bearer ${TOKEN}` },
        });
        expect(jarvis.status).toBe(200);
        const jarvisBody = await jarvis.json() as { result: Array<{ id: string; status: string }> };
        expect(jarvisBody.result.map((m) => m.id)).toContain(createdBody.result.id);
        const dispatch = await fetch(`http://127.0.0.1:${port}/v1/enterprise/dispatch`, {
          method: "POST",
          headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
          body: JSON.stringify({ method: "capabilities", params: {} }),
        });
        expect(dispatch.status).toBe(200);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
}

suite("enterprise-native (SQLite)", () => new SqliteDatabaseClient(":memory:"));

const pgUrl = process.env.TEST_DATABASE_URL?.trim();
if (pgUrl) {
  suite("enterprise-native (PostgreSQL, TEST_DATABASE_URL)",
    () => new PostgresDatabaseClient({ connectionString: pgUrl, schema: "public" }));
} else {
  describe.skip("enterprise-native (PostgreSQL) — TEST_DATABASE_URL not set", () => {
    it("skipped honestly", () => { expect(true).toBe(true); });
  });
}

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { existsSync } from "node:fs";
const registryPath = [join(process.cwd(), "intelligence/agents/registry.yaml"), join(process.cwd(), "../../intelligence/agents/registry.yaml"), join(process.cwd(), "../intelligence/agents/registry.yaml")].find((c) => existsSync(c)) as string;
import {
  checkBusiness, evaluatePack, routeObjective, structureDashboard,
  validateAgentRegistry, type AgentPack,
} from "../src/modules/enterprise-native/structure-registry.js";

describe("perfect structure registry (phase 2)", () => {
  const registry = JSON.parse(
    readFileSync(registryPath, "utf8"),
  ) as { agents: AgentPack[] };

  it("123 differentiated agent packs, no placeholders or templating", () => {
    const v = validateAgentRegistry(registry.agents);
    expect(v.errors).toEqual([]);
    expect(v.agents).toBe(123);
    expect(v.departments).toBe(20);
    expect(v.uniqueMissions).toBe(123);
    expect(v.uniqueDeliverables).toBe(123);
  });

  it("dashboard computed from records, commercial proof stays 0", () => {
    const d = structureDashboard(registry.agents);
    expect(d.valid).toBe(true);
    expect(d.commerciallyProven).toBe(0);
    expect(Object.values(d.byDepartment).reduce((a, b) => a + b, 0)).toBe(123);
  });

  it("business isolation fails closed: walled, paused, unknown", () => {
    expect(checkBusiness("LEX").allowed).toBe(false);
    expect(checkBusiness("personal").allowed).toBe(false);
    expect(checkBusiness("petwise").allowed).toBe(false);
    expect(checkBusiness("unknown-biz").allowed).toBe(false);
    expect(checkBusiness("trinity-to-start").allowed).toBe(true);
  });

  it("smallest effective workflow; ambiguity and walled escalate", () => {
    const booking = routeObjective("fix booking link bug in api", "trinity-studio");
    expect(booking.departments).toContain("engineering");
    expect(booking.departments.length).toBeLessThan(6);
    const venture = routeObjective("launch new business venture", "trinity-studio");
    expect(venture.departments.length).toBe(20);
    expect(routeObjective("do stuff", "trinity-studio").escalate).toBe(true);
    expect(routeObjective("fix bug", "LEX").escalate).toBe(true);
  });

  it("producer cannot score own pack; critical overrides score", () => {
    const pack = registry.agents[0] as AgentPack;
    expect(evaluatePack(pack, pack.id).verdict).toBe("reject");
    expect(evaluatePack(pack, "sentinel").verdict).toBe("pass");
  });
});

import { BUSINESSES, DEPARTMENTS, OWNERSHIP, promotePhase, validateCrossRegistry } from "../src/modules/enterprise-native/structure-registry.js";

describe("cross-registry organization (phase 3)", () => {
  const registry = JSON.parse(
    readFileSync(registryPath, "utf8"),
  ) as { agents: AgentPack[] };

  it("20 department contracts, 19 businesses, ownership map all cross-valid", () => {
    const v = validateCrossRegistry(registry.agents);
    expect(v.errors).toEqual([]);
    expect(v.departments).toBe(20);
    expect(v.businesses).toBe(19);
    expect(v.agentsCovered).toBe(123);
    expect(Object.keys(OWNERSHIP).length).toBe(10);
    for (const d of DEPARTMENTS) expect(d.accountable).not.toBe(d.oversight);
    expect(BUSINESSES.filter((b) => b.status === "walled").length).toBe(3);
  });

  it("phase promotion is one rung, evidence-bound, never self-approved", () => {
    expect(promotePhase("authored", "tested", "CI run evidence 123", "sentinel", "nexus").ok).toBe(false);
    expect(promotePhase("authored", "connected", "", "sentinel", "nexus").ok).toBe(false);
    expect(promotePhase("authored", "connected", "staging smoke evidence", "nexus", "nexus").ok).toBe(false);
    expect(promotePhase("verified", "commercially_proven", "dashboard looks good", "sentinel", "nexus").ok).toBe(false);
    expect(promotePhase("authored", "connected", "staging smoke evidence", "sentinel", "nexus").ok).toBe(true);
  });
});
