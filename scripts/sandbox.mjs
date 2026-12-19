import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

const action = process.argv[2];
if (!["up", "test", "certify", "down"].includes(action)) throw new Error("Use up, test, certify or down");
const envFile = "deploy/sandbox/.env.local";
if (!existsSync(envFile)) {
  writeFileSync(envFile, ["SANDBOX_DB_PASSWORD", "SANDBOX_AUTH_SECRET"].map(key => key + "=" + randomBytes(32).toString("hex")).join("\n") + "\n", { mode: 0o600 });
}
const env = { PATH: process.env.PATH, HOME: process.env.HOME, SYSTEMROOT: process.env.SYSTEMROOT };
function compose(...args) {
  const result = spawnSync("docker", ["compose", "--env-file", envFile, "-p", "triapp-sandbox", "-f", "deploy/sandbox/compose.yml", ...args], { env, stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error("Sandbox command failed: " + args.join(" "), { cause: result.error });
}
async function wait(url) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try { if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error("Sandbox health failed: " + url);
}
if (action === "down") compose("down", "--volumes");
else {
  if (action === "up" || action === "certify") compose("up", "--build", "-d", "--wait");
  if (action === "test" || action === "certify") {
    await wait("http://127.0.0.1:18301/health/ready");
    await wait("http://127.0.0.1:18300/");
    compose("exec", "-T", "worker", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/health/ready', timeout=5)");
    compose("exec", "-T", "api", "npx", "--no-install", "tsx", "deploy/sandbox/finance-smoke.ts");
  }
}
