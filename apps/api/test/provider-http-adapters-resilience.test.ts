import { execFileSync } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  NeokensHttpAdapter,
  OmniRouteHttpAdapter,
} from "../src/modules/providers/http-adapters.js";
import type { VerifiedModelDescriptor } from "../src/modules/providers/model-gateway.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..", "..");
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length > 0) {
    const fn = closers.pop();
    if (fn) await fn();
  }
});

async function startStubHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  return `http://127.0.0.1:${port}`;
}

const SAMPLE_FREE_MODEL: VerifiedModelDescriptor = {
  provider: "omniroute",
  modelId: "free-router-v1",
  tier: "free_eligible",
  maxCostCentsPerCall: 0,
  supportsTools: true,
  supportsJsonMode: true,
  supportsPromptCaching: false,
  verified: true,
};

const SAMPLE_NEOKENS_MODEL: VerifiedModelDescriptor = {
  provider: "neokens",
  modelId: "claude-sonnet-verified",
  tier: "prepaid_standard",
  maxCostCentsPerCall: 15,
  supportsTools: true,
  supportsJsonMode: true,
  supportsPromptCaching: true,
  verified: true,
};

describe("Provider HTTP Adapters Resilience & Commissioning Verifier", () => {
  it("validates OmniRouteHttpAdapter URL hygiene, health checks, and HTTP 200/401/402/429/500/malformed handling", async () => {
    expect(() => new OmniRouteHttpAdapter({ baseUrl: "ftp://invalid-scheme.local", apiKey: "k" })).toThrow(
      /must start with http/i,
    );

    const unconf = new OmniRouteHttpAdapter({});
    expect(unconf.isConfigured()).toBe(false);
    expect((await unconf.healthCheck()).healthy).toBe(false);

    let mode: "ok" | "401" | "402" | "429" | "500" | "malformed" = "ok";
    const baseUrl = await startStubHttpServer((req, res) => {
      if (req.url === "/models") {
        if (mode === "500") {
          res.writeHead(500).end("upstream down");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [] }));
        return;
      }
      if (mode === "401") {
        res.writeHead(401).end("invalid key");
        return;
      }
      if (mode === "402") {
        res.writeHead(402).end("prepaid depleted");
        return;
      }
      if (mode === "429") {
        res.writeHead(429).end("slow down");
        return;
      }
      if (mode === "500") {
        res.writeHead(500).end("crash");
        return;
      }
      if (mode === "malformed") {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [] }));
        return;
      }
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(
          JSON.stringify({
            id: "req_omni_1",
            choices: [{ message: { content: "Verified free response" } }],
            usage: { prompt_tokens: 12, completion_tokens: 8 },
          }),
        );
    });

    const adapter = new OmniRouteHttpAdapter({
      baseUrl,
      apiKey: "test-omni-key",
      verifiedModels: [SAMPLE_FREE_MODEL],
    });
    expect(adapter.isConfigured()).toBe(true);
    expect((await adapter.healthCheck()).healthy).toBe(true);

    const ok = await adapter.invoke({
      modelId: "free-router-v1",
      prompt: "Summarize status",
      maxOutputTokens: 100,
      idempotencyKey: "omni-1",
    });
    expect(ok.text).toBe("Verified free response");
    expect(ok.actualCostCents).toBe(0);

    for (const errMode of ["401", "402", "429", "500", "malformed"] as const) {
      mode = errMode;
      await expect(
        adapter.invoke({
          modelId: "free-router-v1",
          prompt: "Test failure",
          maxOutputTokens: 50,
          idempotencyKey: `omni-${errMode}`,
        }),
      ).rejects.toThrow();
    }
    expect((await adapter.healthCheck()).healthy).toBe(true);
    mode = "500";
    expect((await adapter.healthCheck()).healthy).toBe(false);
  });

  it("tests NeokensHttpAdapter across both Anthropic Messages API and OpenAI-compatible protocols with cost headers & error classification", async () => {
    let mode: "ok" | "empty" | "429" | "402" = "ok";
    const baseUrl = await startStubHttpServer((req, res) => {
      if (mode === "429") {
        res.writeHead(429).end("rate limited");
        return;
      }
      if (mode === "402") {
        res.writeHead(402).end("no prepaid credit");
        return;
      }
      if (req.url === "/messages") {
        if (mode === "empty") {
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ content: [] }));
          return;
        }
        res
          .writeHead(200, {
            "content-type": "application/json",
            "x-neokens-cost-cents": "7",
          })
          .end(
            JSON.stringify({
              id: "msg_neo_1",
              content: [{ type: "text", text: "Strategic plan verified" }],
              usage: {
                input_tokens: 100,
                output_tokens: 40,
                cache_read_input_tokens: 80,
                cache_creation_input_tokens: 20,
              },
            }),
          );
        return;
      }
      if (req.url === "/chat/completions") {
        if (mode === "empty") {
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [] }));
          return;
        }
        res
          .writeHead(200, {
            "content-type": "application/json",
            "x-neokens-cost-cents": "9",
          })
          .end(
            JSON.stringify({
              id: "chat_neo_1",
              choices: [{ message: { content: "OpenAI-compat response verified" } }],
              usage: { prompt_tokens: 50, completion_tokens: 25 },
            }),
          );
        return;
      }
      res.writeHead(404).end();
    });

    const anthropicAdapter = new NeokensHttpAdapter({
      baseUrl,
      apiKey: "test-neo-key",
      protocol: "anthropic",
      verifiedModels: [SAMPLE_NEOKENS_MODEL],
    });
    const resAnth = await anthropicAdapter.invoke({
      modelId: "claude-sonnet-verified",
      systemPrompt: "You are APEX.",
      prompt: "Analyze Q4 margin",
      maxOutputTokens: 200,
      idempotencyKey: "neo-anth-1",
    });
    expect(resAnth.text).toBe("Strategic plan verified");
    expect(resAnth.actualCostCents).toBe(7);

    mode = "empty";
    await expect(
      anthropicAdapter.invoke({
        modelId: "claude-sonnet-verified",
        prompt: "Empty test",
        maxOutputTokens: 50,
        idempotencyKey: "neo-anth-empty",
      }),
    ).rejects.toThrow(/empty text content/i);

    mode = "ok";
    const openaiAdapter = new NeokensHttpAdapter({
      baseUrl,
      apiKey: "test-neo-key",
      protocol: "openai_compatible",
      verifiedModels: [SAMPLE_NEOKENS_MODEL],
    });
    const resOai = await openaiAdapter.invoke({
      modelId: "claude-sonnet-verified",
      systemPrompt: "System",
      prompt: "Summarize",
      maxOutputTokens: 100,
      idempotencyKey: "neo-oai-1",
    });
    expect(resOai.text).toBe("OpenAI-compat response verified");
    expect(resOai.actualCostCents).toBe(9);

    for (const errMode of ["empty", "429", "402"] as const) {
      mode = errMode;
      await expect(
        openaiAdapter.invoke({
          modelId: "claude-sonnet-verified",
          prompt: "Fail",
          maxOutputTokens: 50,
          idempotencyKey: `neo-oai-${errMode}`,
        }),
      ).rejects.toThrow();
    }
  });

  it("verifies commission-verify.mjs readiness reporting and USD $5/day prepaid ceiling enforcement", () => {
    const scriptPath = resolve(repoRoot, "scripts", "commission-verify.mjs");

    // 1. All 18 secrets present + $5/day cap -> ready_to_commission (n8n backup disabled by default)
    const fullEnv: Record<string, string> = {
      DATABASE_URL: "postgres://user:pass@localhost:5432/triapp",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_ANON_KEY: "anon-key",
      TRINITY_AUTH_TOKEN_SECRET: "secret-32-chars-minimum-value-here",
      INTERNAL_WORKER_SECRET: "worker-secret",
      STRIPE_SECRET_KEY: "sk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec_example",
      GHL_API_KEY: "ghl-key",
      GHL_LOCATION_ID: "loc-1",
      GHL_WEBHOOK_PUBLIC_KEY: "pub-key",
      OMNIROUTE_BASE_URL: "https://omni.example.com",
      NEOKENS_API_KEY: "neo-key",
      OPENAI_API_KEY: "oa-key",
      LTX_API_KEY: "ltx-key",
      ELEVENLABS_API_KEY: "el-key",
      TELEGRAM_BOT_TOKEN: "tg-token",
      RENDER_API_KEY: "rnd_key_example",
      RENDER_WORKFLOW_SERVICE_ID: "srv_trinity_primary",
      TRINITY_PREPAID_ONLY: "true",
      TRINITY_MAX_DAILY_BUDGET_CENTS: "500",
    };
    const readyOut = JSON.parse(
      execFileSync(process.execPath, [scriptPath], { env: fullEnv, encoding: "utf8" }),
    ) as {
      status: string;
      configuredSecrets: number;
      financialCeilingCompliant: boolean;
      renderFailoverBackup: { enabled: boolean; mode: string };
    };
    expect(readyOut.status).toBe("ready_to_commission");
    expect(readyOut.configuredSecrets).toBe(18);
    expect(readyOut.financialCeilingCompliant).toBe(true);
    expect(readyOut.renderFailoverBackup.enabled).toBe(false);
    expect(readyOut.renderFailoverBackup.mode).toBe("disabled_render_only");

    // 2. Exceeding $5/day cap (9999 cents) MUST fail financialCeilingCompliant
    // and the gate MUST exit non-zero (D-007; --allow-missing is report-only).
    expect(() =>
      execFileSync(process.execPath, [scriptPath], {
        env: { ...fullEnv, TRINITY_MAX_DAILY_BUDGET_CENTS: "9999" },
        encoding: "utf8",
      }),
    ).toThrow();
    const overCapOut = JSON.parse(
      execFileSync(process.execPath, [scriptPath, "--allow-missing"], {
        env: { ...fullEnv, TRINITY_MAX_DAILY_BUDGET_CENTS: "9999" },
        encoding: "utf8",
      }),
    ) as { status: string; financialCeilingCompliant: boolean };
    expect(overCapOut.financialCeilingCompliant).toBe(false);
    expect(overCapOut.status).toBe("owner_secrets_required");
  });
});
