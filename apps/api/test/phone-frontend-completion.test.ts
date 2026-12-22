import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { GovernanceService } from "../src/modules/governance/governance-service.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { PhoneReadService } from "../src/modules/phone/phone-read-service.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

const SECRET = "test-signing-secret-at-least-32-chars-long";

describe("frontend completion phone slice (BT-01..BT-21 server)", () => {
  const clients: SqliteDatabaseClient[] = [];
  afterEach(async () => { while (clients.length) await clients.pop()?.close(); });

  async function setup(config: { signingSecret?: string } = { signingSecret: SECRET }) {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const ws = await workspaces.createWorkspace({ slug: "hq-phone", name: "HQ", ownerUserId: "owner-1" });
    const workspaceId = ws.workspace.id;
    const phone = new PhoneReadService(db, workspaces, config);
    const governance = new GovernanceService(db, workspaces, new EventOutboxService(db));
    return { db, workspaces, workspaceId, phone, governance };
  }

  it("calendar manual events with sync honesty; threads CRUD + messages", async () => {
    const { phone, workspaceId } = await setup();
    const ev = await phone.createCalendarEvent({
      workspaceId, actorUserId: "owner-1", title: "Review", startsAt: "2026-12-23T14:00:00Z",
      reminderMinutesBefore: 30,
    });
    expect(ev.source).toBe("manual_tri");
    const cal = await phone.listCalendar({ workspaceId, actorUserId: "owner-1" });
    expect(cal.events).toHaveLength(1);
    expect(cal.sync.state).toBe("not_connected");
    expect(cal.events[0]?.lastSyncedAt).toBeNull();

    const thread = await phone.createThread({ workspaceId, actorUserId: "owner-1", title: "APEX" });
    await phone.appendThreadMessage({
      workspaceId, actorUserId: "owner-1", threadId: thread.id, role: "owner", content: "hola",
    });
    const detail = await phone.threadDetail({ workspaceId, actorUserId: "owner-1", threadId: thread.id });
    expect(detail.messages).toHaveLength(1);
    await phone.deleteThread({ workspaceId, actorUserId: "owner-1", threadId: thread.id });
    await expect(phone.threadDetail({ workspaceId, actorUserId: "owner-1", threadId: thread.id }))
      .rejects.toThrow(/not found/i);
    await expect(phone.listCalendar({ workspaceId, actorUserId: "stranger" })).rejects.toThrow();
  });

  it("idempotency replays without re-running and conflicts on different body", async () => {
    const { phone, workspaceId } = await setup();
    let runs = 0;
    const run = async () => ({ status: 201, body: { n: ++runs } });
    const a = await phone.idempotent({ workspaceId, route: "POST /x", key: "key-12345678", requestBody: { a: 1 }, run });
    const b = await phone.idempotent({ workspaceId, route: "POST /x", key: "key-12345678", requestBody: { a: 1 }, run });
    expect(a.body.n).toBe(1); expect(b.body.n).toBe(1); expect(b.replayed).toBe(true); expect(runs).toBe(1);
    await expect(phone.idempotent({
      workspaceId, route: "POST /x", key: "key-12345678", requestBody: { a: 2 }, run,
    })).rejects.toThrow(/different request/i);
  });

  it("signed upload intent hash-bound; fail-closed without secret", async () => {
    const { phone, workspaceId } = await setup();
    const sha = createHash("sha256").update("hello").digest("hex");
    const intent = await phone.createUploadIntent({
      workspaceId, actorUserId: "owner-1", filename: "a.txt", mimeType: "text/plain",
      byteSize: 5, sha256: sha, purpose: "apex_attachment",
    });
    await expect(phone.completeUpload({
      workspaceId, actorUserId: "owner-1", intentId: intent.intentId, token: intent.token,
      sha256: "0".repeat(64),
    })).rejects.toThrow(/hash/i);
    const done = await phone.completeUpload({
      workspaceId, actorUserId: "owner-1", intentId: intent.intentId, token: intent.token, sha256: sha,
    });
    expect(done.status).toBe("completed");
    const again = await phone.completeUpload({
      workspaceId, actorUserId: "owner-1", intentId: intent.intentId, token: intent.token, sha256: sha,
    });
    expect(again.deduplicated).toBe(true);

    const noSecret = await setup({});
    await expect(noSecret.phone.createUploadIntent({
      workspaceId: noSecret.workspaceId, actorUserId: "owner-1", filename: "a.txt",
      mimeType: "text/plain", byteSize: 1, sha256: sha, purpose: "x",
    })).rejects.toThrow(/uncommissioned/i);
  });

  it("orders/ghl/customers/funnels/studio/youtube/push/personal fail-closed honesty", async () => {
    const { db, phone, workspaceId } = await setup();
    expect(await phone.orders({ workspaceId, actorUserId: "owner-1" })).toEqual([]);
    const ghl = await phone.ghlSyncRecords({ workspaceId, actorUserId: "owner-1" });
    expect(ghl.records).toEqual([]);
    expect(await phone.customers({ workspaceId, actorUserId: "owner-1" })).toEqual([]);
    expect(await phone.funnels({ workspaceId, actorUserId: "owner-1" })).toEqual([]);
    expect((await phone.studioAssets({ workspaceId, actorUserId: "owner-1" })).assets).toEqual([]);
    const yt = await phone.youtubeStatus({ workspaceId, actorUserId: "owner-1" });
    expect(yt.connected).toBe(false);
    expect(yt.state).toBe("uncommissioned_no_youtube_oauth");
    const push = await phone.pushStatus({ actorUserId: "owner-1" });
    expect(push.sending).toBe("uncommissioned_no_firebase_config");
    expect(push.closedAppAlerts).toBe(false);
    const personal = await phone.personalConnectors({ workspaceId, actorUserId: "owner-1" });
    expect(personal.connectors.every((c) => c.state === "not_connected")).toBe(true);
    // seeded order + delivery read-back
    await db.query(
      `INSERT INTO products (id, workspace_id, code, name, price_cents, currency, checkout_enabled, stripe_price_id, created_at)
       VALUES ('p1',$1,'CODE','Prod',1000,'USD',0,NULL,'2026-12-22T00:00:00Z')`, [workspaceId]);
    await db.query(
      `INSERT INTO orders (id, workspace_id, product_id, customer_ref, amount_cents, status, external_payment_id, created_at, updated_at)
       VALUES ('o1',$1,'p1','cust',1000,'payment_verified','pay_1','2026-12-22T00:00:00Z','2026-12-22T00:00:00Z')`, [workspaceId]);
    const orders = await phone.orders({ workspaceId, actorUserId: "owner-1" });
    expect(orders[0]?.paymentState).toBe("processor_verified");
    expect(orders[0]?.delivery).toBeNull();
  });

  it("approval carries businessId (BT-19); mission extras honest zeros", async () => {
    const { db, phone, workspaceId, governance } = await setup();
    const approval = await governance.createApprovalRequest({
      workspaceId, requestedBy: "owner-1", actionType: "test.action", targetId: "t1",
      summary: "s", businessId: "biz-1",
    });
    expect(approval.businessId).toBe("biz-1");
    const listed = await governance.listApprovals({ workspaceId, actorUserId: "owner-1" });
    expect(listed[0]?.businessId).toBe("biz-1");
    await db.query(
      `INSERT INTO projects (id, workspace_id, name, objective, status, created_at, updated_at)
       VALUES ('pr1',$1,'P','O','active','2026-12-22T00:00:00Z','2026-12-22T00:00:00Z')`, [workspaceId]);
    await db.query(
      `INSERT INTO missions (id, workspace_id, project_id, objective, priority, autonomy_level, budget_cap_cents, status, stop_conditions_json, created_at, updated_at)
       VALUES ('m1',$1,'pr1','Obj','high',1,500,'approved','["stop"]','2026-12-22T00:00:00Z','2026-12-22T00:00:00Z')`, [workspaceId]);
    const extras = await phone.missionExtras({ workspaceId, missionId: "m1", actorUserId: "owner-1" });
    expect(extras.steps).toEqual([]);
    expect(extras.inspections).toEqual([]);
    expect((extras.cost as { modelCostCents: number }).modelCostCents).toBe(0);
  });
});
