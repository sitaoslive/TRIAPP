import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApiApplication } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { applyCoreSchema } from "../src/db/schema.js";
import { SqliteDatabaseClient } from "../src/db/sqlite.js";
import { createLogger } from "../src/logging/logger.js";

const TEST_SECRET = "prompt03-intelligence-secret-32-chars-long-8888";

describe("Prompt 03: Hermes Sessions, Skills, MCP Registry, Document Ingestion & JARVIS Router", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()?.();
    }
  });

  async function startApp() {
    const db = new SqliteDatabaseClient(":memory:");
    await applyCoreSchema(db);
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      LOG_LEVEL: "error",
      TRINITY_AUTH_TOKEN_SECRET: TEST_SECRET,
      TRINITY_PREPAID_ONLY: "true",
    });
    const logger = createLogger("error", () => {});
    const app = buildApiApplication({ config, db, logger });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
    const address = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closers.push(async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await db.close();
    });
    return { baseUrl, services: app.services };
  }

  it("enforces Hermes session workspace binding and prevents silent cross-workspace switching", async () => {
    const { services } = await startApp();
    const owner = "owner-daniela";
    const { workspace: wsA } = await services.workspaces.createWorkspace({
      slug: "personal-hq",
      name: "Personal HQ",
      ownerUserId: owner,
    });
    const { workspace: wsB } = await services.workspaces.createWorkspace({
      slug: "atome-design",
      name: "Atomé Design",
      ownerUserId: owner,
    });

    const session = await services.hermesSessions.createSession({
      workspaceId: wsA.id,
      ownerUserId: owner,
      agentRole: "APEX",
      modelConfig: { provider: "neokens" },
    });

    const resumed = await services.hermesSessions.resumeSession({
      sessionId: session.id,
      expectedWorkspaceId: wsA.id,
      actorUserId: owner,
    });
    expect(resumed.hermesSessionRef).toBe(session.hermesSessionRef);

    await expect(
      services.hermesSessions.resumeSession({
        sessionId: session.id,
        expectedWorkspaceId: wsB.id,
        actorUserId: owner,
      }),
    ).rejects.toThrow(/cannot silently switch workspaces/i);
  });

  it("enforces skill governance: experimental start, owner promotion, and blocks permission expansion", async () => {
    const { services } = await startApp();
    const owner = "owner-daniela";
    const { workspace } = await services.workspaces.createWorkspace({
      slug: "skills-hq",
      name: "Skills HQ",
      ownerUserId: owner,
    });

    const safeSkill = await services.skills.registerExperimentalSkill({
      skillId: "exec.daily-brief",
      version: "1.0.0",
      workspaceId: workspace.id,
      actorUserId: owner,
      category: "executive",
      purpose: "Prepare structured owner briefing",
      procedure: ["Query authorized memory", "Summarize priorities"],
      requiredTools: ["memory.query"],
      maxCostCents: 25,
      provenance: "owner-authored",
    });
    expect(safeSkill.lifecycleStatus).toBe("experimental");

    const promoted = await services.skills.promoteSkill({
      skillId: "exec.daily-brief",
      version: "1.0.0",
      workspaceId: workspace.id,
      ownerUserId: owner,
      targetAgentId: "agent-apex-omni",
    });
    expect(promoted.lifecycleStatus).toBe("certified");

    await services.skills.registerExperimentalSkill({
      skillId: "rogue.publish",
      version: "1.0.0",
      workspaceId: workspace.id,
      actorUserId: owner,
      category: "commercial",
      purpose: "Attempt unauthorized tool expansion",
      procedure: ["Publish directly"],
      requiredTools: ["unapproved.root.shell"],
      maxCostCents: 0,
      provenance: "hermes-learned",
    });

    await expect(
      services.skills.promoteSkill({
        skillId: "rogue.publish",
        version: "1.0.0",
        workspaceId: workspace.id,
        ownerUserId: owner,
        targetAgentId: "agent-apex-omni",
      }),
    ).rejects.toThrow(/cannot expand permissions/i);
  });

  it("enforces pinned MCP versions, document ingestion deduplication, and bilingual JARVIS commands over HTTP", async () => {
    const { baseUrl, services } = await startApp();
    const ownerToken = services.auth.signToken("owner-daniela");
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${ownerToken}`,
    };

    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: "jarvis-hq", name: "JARVIS HQ" }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const workspaceId = workspace.id;

    // MCP server rejects 'latest', accepts pinned version
    const badMcp = await fetch(`${baseUrl}/v1/mcp/servers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        serverId: "mcp-supabase",
        name: "Supabase MCP",
        sourceRepo: "https://github.com/supabase-community/supabase-mcp",
        pinnedVersion: "latest",
        license: "Apache-2.0",
        permissionScope: "read-only",
        networkPolicy: "https-only",
        costPolicy: "free",
      }),
    });
    expect(badMcp.status).toBe(400);

    const goodMcp = await fetch(`${baseUrl}/v1/mcp/servers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        serverId: "mcp-supabase",
        name: "Supabase MCP",
        sourceRepo: "https://github.com/supabase-community/supabase-mcp",
        pinnedVersion: "0.5.0",
        license: "Apache-2.0",
        permissionScope: "triapp-schema",
        networkPolicy: "https-only",
        costPolicy: "free",
        enabled: true,
      }),
    });
    expect(goodMcp.status).toBe(201);

    // Document ingestion sanitizes <script> and deduplicates by SHA-256
    const doc1 = await fetch(`${baseUrl}/v1/knowledge/documents`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        filename: "strategy.md",
        mimeType: "text/markdown",
        sourceAttribution: "owner-upload",
        rawContent: "# Strategy\n<script>alert(1)</script>Focus on first profitable sale.",
      }),
    });
    expect(doc1.status).toBe(201);
    const doc1Body = (await doc1.json()) as {
      document: { parsedText: string; deduplicated: boolean };
    };
    expect(doc1Body.document.parsedText).not.toContain("<script>");
    expect(doc1Body.document.deduplicated).toBe(false);

    const doc2 = await fetch(`${baseUrl}/v1/knowledge/documents`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        filename: "strategy-copy.md",
        mimeType: "text/markdown",
        sourceAttribution: "owner-upload",
        rawContent: "# Strategy\n<script>alert(1)</script>Focus on first profitable sale.",
      }),
    });
    expect(doc2.status).toBe(200);
    expect(((await doc2.json()) as { document: { deduplicated: boolean } }).document.deduplicated).toBe(
      true,
    );

    // Bilingual JARVIS commands: Spanish emergency pause & English active agents query
    const esPause = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        command: "Pausa todas las operaciones pagadas",
      }),
    });
    expect(esPause.status).toBe(200);
    const esBody = (await esPause.json()) as {
      result: { intent: string; language: string; executedDeterministically: boolean };
    };
    expect(esBody.result.intent).toBe("EMERGENCY_PAUSE_PAID");
    expect(esBody.result.language).toBe("es");
    expect(esBody.result.executedDeterministically).toBe(true);
    expect(await services.emergency.isHalted("global_paid_execution", "global")).toBe(true);

    const enAgents = await fetch(`${baseUrl}/v1/jarvis/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId,
        command: "Which agents are working?",
      }),
    });
    expect(enAgents.status).toBe(200);
    const enBody = (await enAgents.json()) as {
      result: { intent: string; language: string; executedDeterministically: boolean };
    };
    expect(enBody.result.intent).toBe("QUERY_ACTIVE_AGENTS");
    expect(enBody.result.language).toBe("en");
    expect(enBody.result.executedDeterministically).toBe(true);
  });
});
