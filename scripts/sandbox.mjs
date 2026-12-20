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
if (action === "down") compose("down", "--volumes");
else {
  if (action === "up" || action === "certify") compose("up", "--build", "-d", "--wait");
  if (action === "test" || action === "certify") {
    // Probe from inside the isolated network; a host-published port may not route on internal bridges.
    compose("exec", "-T", "web", "node", "-e", "Promise.all([fetch('http://api:3001/health/ready'),fetch('http://127.0.0.1:3000/')]).then(rs=>{if(rs.some(r=>!r.ok))process.exit(1)}).catch(e=>{console.error(e.message);process.exit(1)})");
    compose("exec", "-T", "worker", "python", "-c", "import os, urllib.request, urllib.error; r=urllib.request.urlopen('http://127.0.0.1:8080/health/ready', timeout=5); assert r.status == 200; req=urllib.request.Request('http://127.0.0.1:8080/v1/worker/metrics', headers={'Authorization':'Bearer '+os.environ['INTERNAL_WORKER_SECRET']}); assert urllib.request.urlopen(req,timeout=5).status == 200");
    compose("exec", "-T", "web", "node", "-e", "Promise.all([fetch('http://api:3001/v1/workspaces'),fetch('http://worker:8080/v1/worker/metrics')]).then(rs=>{if(rs[0].status!==401||rs[1].status!==401)process.exit(1)}).catch(()=>process.exit(1))");
    compose("exec", "-T", "api", "npx", "--no-install", "tsx", "deploy/sandbox/finance-smoke.ts");
    compose("exec", "-T", "api", "npx", "--no-install", "tsx", "deploy/sandbox/mission-smoke.ts");
  }
}
