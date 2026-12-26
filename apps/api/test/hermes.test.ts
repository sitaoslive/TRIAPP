import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { PolicyBlockedError } from "../src/errors/app-error.js";
import {
  HermesRouter,
  WebhookHermesTransport,
  HttpChannelHermesTransport,
  isWithinQuietHours,
  type HermesTransportAdapter,
} from "../src/modules/hermes/hermes-router.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-2F: HermesRouter", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup(transports?: readonly HermesTransportAdapter[]) {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "hermes-ws",
      name: "Hermes WS",
      ownerUserId: "owner-1",
    });
    const hermes = new HermesRouter(db, transports ? { transports } : undefined);
    return { workspace, hermes };
  }

  it("enforces America/New_York quiet hours (20:00-06:00)", () => {
    // 2026-12-18 22:00 EST = 2026-12-19 03:00 UTC -> quiet hours
    expect(isWithinQuietHours(new Date("2026-12-19T03:00:00.000Z"))).toBe(true);
    // 2026-12-18 14:00 EST = 2026-12-18 19:00 UTC -> allowed
    expect(isWithinQuietHours(new Date("2026-12-18T19:00:00.000Z"))).toBe(false);
  });

  it("fails closed on suppression, quiet hours, and unconfigured transports", async () => {
    const { workspace, hermes } = await setup();
    const daytimeUtc = new Date("2026-12-18T19:00:00.000Z"); // 14:00 EST
    const quietUtc = new Date("2026-12-19T03:00:00.000Z"); // 22:00 EST

    // Suppressed recipient blocked
    await hermes.suppressRecipient({
      workspaceId: workspace.id,
      channel: "email",
      recipient: "optout@example.com",
      reason: "User unsubscribed",
    });

    await expect(
      hermes.dispatch({
        workspaceId: workspace.id,
        idempotencyKey: "msg-suppressed",
        channel: "email",
        recipient: "optout@example.com",
        body: "Hello",
        now: daytimeUtc,
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Quiet hours blocked
    await expect(
      hermes.dispatch({
        workspaceId: workspace.id,
        idempotencyKey: "msg-quiet",
        channel: "email",
        recipient: "ok@example.com",
        body: "Hello",
        now: quietUtc,
      }),
    ).rejects.toThrow(PolicyBlockedError);

    // Daytime with no verified transport fails closed (never fakes send)
    await expect(
      hermes.dispatch({
        workspaceId: workspace.id,
        idempotencyKey: "msg-unconfigured",
        channel: "email",
        recipient: "ok@example.com",
        body: "Hello",
        now: daytimeUtc,
      }),
    ).rejects.toThrow(PolicyBlockedError);
  });

  it("dispatches idempotently when an explicitly verified transport is registered", async () => {
    let sendCount = 0;
    const verifiedWebhook: HermesTransportAdapter = {
      channel: "webhook",
      verified: true,
      async send() {
        sendCount += 1;
        return { providerMessageId: `wh-${sendCount}` };
      },
    };

    const { workspace, hermes } = await setup([verifiedWebhook]);
    const daytimeUtc = new Date("2026-12-18T19:00:00.000Z");

    const first = await hermes.dispatch({
      workspaceId: workspace.id,
      idempotencyKey: "wh-key-1",
      channel: "webhook",
      recipient: "https://hooks.internal/test",
      body: "Alert payload",
      now: daytimeUtc,
    });
    expect(first.status).toBe("sent");
    expect(sendCount).toBe(1);

    // Idempotent replay does not send twice
    const second = await hermes.dispatch({
      workspaceId: workspace.id,
      idempotencyKey: "wh-key-1",
      channel: "webhook",
      recipient: "https://hooks.internal/test",
      body: "Alert payload",
      now: daytimeUtc,
    });
    expect(second.id).toBe(first.id);
    expect(sendCount).toBe(1);
  });
});


describe("Hermes relay evidence", () => {
  const input = { workspaceId: "synthetic", recipient: "test@example.com", body: "test", idempotencyKey: "local-key" };
  for (const channel of ["webhook", "email"] as const) {
    const transport = (payload: unknown) => {
      const config = { url: "https://example.com/relay", fetchImpl: (async () => new Response(JSON.stringify(payload), { status: 200 })) as typeof fetch };
      return channel === "webhook" ? new WebhookHermesTransport(config) : new HttpChannelHermesTransport(channel, config);
    };
    it(`${channel} rejects missing or invalid external evidence`, async () => {
      for (const payload of [{}, { id: "" }, { id: 123 }, { providerMessageId: " " }]) {
        await expect(transport(payload).send(input)).rejects.toThrow(/no provider message ID/);
      }
    });
    it(`${channel} preserves provider-issued evidence`, async () => {
      await expect(transport({ id: "external-123" }).send(input)).resolves.toEqual({ providerMessageId: "external-123" });
    });
  }
});
