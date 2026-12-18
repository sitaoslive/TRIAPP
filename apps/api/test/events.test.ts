import { afterEach, describe, expect, it } from "vitest";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { EventOutboxService } from "../src/modules/events/outbox-service.js";
import { WorkspaceService } from "../src/modules/workspaces/workspace-service.js";

describe("WP-2D: EventOutboxService", () => {
  const clients: SqliteDatabaseClient[] = [];

  afterEach(async () => {
    while (clients.length > 0) {
      await clients.pop()?.close();
    }
  });

  async function setup() {
    const db = new SqliteDatabaseClient(":memory:");
    clients.push(db);
    await applyCoreSchema(db);
    const workspaces = new WorkspaceService(db);
    const { workspace } = await workspaces.createWorkspace({
      slug: "events-ws",
      name: "Events WS",
      ownerUserId: "owner-1",
    });
    const outbox = new EventOutboxService(db);
    return { workspace, outbox };
  }

  it("deduplicates by eventId and transitions through publish and dead-letter states", async () => {
    const { workspace, outbox } = await setup();
    const t0 = new Date("2026-12-18T12:00:00.000Z");

    const first = await outbox.enqueue({
      eventId: "evt-1",
      workspaceId: workspace.id,
      eventType: "workspace.created",
      payload: { slug: workspace.slug },
      maxAttempts: 2,
      now: t0,
    });
    expect(first.deduplicated).toBe(false);

    const dup = await outbox.enqueue({
      eventId: "evt-1",
      workspaceId: workspace.id,
      eventType: "workspace.created",
      payload: { slug: workspace.slug },
      now: t0,
    });
    expect(dup.deduplicated).toBe(true);

    const due = await outbox.listDuePending(10, t0);
    expect(due).toHaveLength(1);

    const retry1 = await outbox.recordFailure("evt-1", "transient timeout", t0);
    expect(retry1.status).toBe("pending");
    expect(retry1.attempts).toBe(1);

    const retry2 = await outbox.recordFailure("evt-1", "permanent error", t0);
    expect(retry2.status).toBe("dead_letter");
    expect(retry2.attempts).toBe(2);

    const second = await outbox.enqueue({
      eventId: "evt-2",
      workspaceId: workspace.id,
      eventType: "health.verified",
      payload: { ok: true },
      now: t0,
    });
    const published = await outbox.markPublished(second.record.eventId, t0);
    expect(published.status).toBe("published");
  });
});
