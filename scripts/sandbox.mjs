#!/usr/bin/env node
/**
 * Tier-1 sandbox CLI.
 *   npm run sandbox        up + health/report + down (CI-friendly)
 *   npm run sandbox:up     up and stay up (Ctrl-C = down, clean teardown)
 * Uses tsx to run the TypeScript stack directly; no build step, no network
 * beyond loopback, no credentials.
 */
import { spawnSync } from "node:child_process";

const mode = process.argv[2] ?? "run";
const runner = `
(async () => {
  const { startSandboxStack, SANDBOX_SCENARIOS } = await import("./apps/api/src/modules/sandbox/sandbox-stack.ts");
  const sb = await startSandboxStack();
  console.log(JSON.stringify({
    sandbox: "tier1", api: sb.baseUrl, fakes: sb.fakes.baseUrl,
    workspaceId: sb.workspaceId, secondWorkspaceId: sb.secondWorkspaceId,
    scenarios: SANDBOX_SCENARIOS.map(s => s.id + " tier" + s.tier),
    egress: "loopback+fakes only; real provider hosts blocked",
    outbound: "off", social: "off", trading: "paper-only/off", budgetCapCentsPerDay: 500,
    revenueUsd: 0, liveVerified: "0%", production: "NO-GO",
  }, null, 2));
  const health = await sb.fetch(sb.baseUrl + "/health/live");
  console.log("health/live", health.status);
  if (${JSON.stringify(mode)} === "up") {
    console.log("Sandbox up. Expo: EXPO_PUBLIC_TRI_API_URL=" + sb.baseUrl + " EXPO_PUBLIC_TRI_ENV=sandbox");
    console.log("Ctrl-C to stop (clean teardown).");
    await new Promise((resolve) => process.on("SIGINT", resolve));
  }
  await sb.stop();
  console.log("Sandbox down: fakes stopped, API closed, in-memory DB discarded.");
})().catch((e) => { console.error(e); process.exit(1); });
`;
const result = spawnSync("npx", ["tsx", "--eval", runner], { stdio: "inherit" });
process.exit(result.status ?? 1);
