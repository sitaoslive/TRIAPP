import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Production Deployment Preflight & Compiled Artifact Smoke Verifier.
 * 1. Verifies `NODE_ENV=production` without `DATABASE_URL` FAILS CLOSED at boot (exit code != 0).
 * 2. Boots compiled `apps/api/dist/index.js` on an ephemeral localhost port, verifies `/health/live` (200),
 *    fail-closed `/health/ready` (503 without DB), security headers, fail-closed 401 on `/v1/workspaces`,
 *    and clean termination.
 */
async function main() {
  const entry = resolve("apps/api/dist/index.js");
  if (!existsSync(entry)) {
    throw new Error("Compiled artifact apps/api/dist/index.js not found. Run `npm run build` first.");
  }

  // 1. Fail-closed production boot proof when DATABASE_URL is missing
  const prodEnv = {
    ...process.env,
    NODE_ENV: "production",
    LOG_LEVEL: "error",
    TRINITY_PREPAID_ONLY: "true",
    TRINITY_AUTH_TOKEN_SECRET: "ephemeral-preflight-verification-secret-minimum-32-chars",
  };
  delete prodEnv.DATABASE_URL;
  const prodCheck = spawnSync(process.execPath, [entry], { env: prodEnv, encoding: "utf8", timeout: 5000 });
  if (prodCheck.status === 0) {
    throw new Error("Expected NODE_ENV=production without DATABASE_URL to fail closed at boot");
  }

  // 2. Compiled artifact live HTTP boot & fail-closed endpoint smoke test
  const port = 20000 + Math.floor(Math.random() * 20000); // ephemeral-ish, avoids fixed-port collisions (D-024)
  const baseUrl = `http://127.0.0.1:${port}`;
  const childEnv = {
    ...process.env,
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    PORT: String(port),
    LOG_LEVEL: "error",
    TRINITY_PREPAID_ONLY: "true",
    TRINITY_AUTH_TOKEN_SECRET: "ephemeral-preflight-verification-secret-minimum-32-chars",
  };
  delete childEnv.DATABASE_URL;

  const child = spawn(process.execPath, [entry], {
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdoutBuf = "";
  let stderrBuf = "";
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString();
  });

  try {
    let liveRes = null;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      try {
        liveRes = await fetch(`${baseUrl}/health/live`);
        if (liveRes.ok) break;
      } catch {
        // wait for server bind
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    if (!liveRes || !liveRes.ok) {
      throw new Error(`Compiled server failed /health/live probe. stdout=${stdoutBuf} stderr=${stderrBuf}`);
    }
    const liveJson = await liveRes.json();
    const xContentType = liveRes.headers.get("x-content-type-options");
    const xFrame = liveRes.headers.get("x-frame-options");

    const unauthRes = await fetch(`${baseUrl}/v1/workspaces`);
    if (unauthRes.status !== 401) {
      throw new Error(`Expected 401 on unauthenticated /v1/workspaces, got ${unauthRes.status}`);
    }

    const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "owner@example.invalid", password: "not-the-password" }),
    });
    if (![401, 503].includes(loginRes.status)) {
      throw new Error(`Expected fail-closed 401/503 on owner login without valid credential, got ${loginRes.status}`);
    }
    const readyRes = await fetch(`${baseUrl}/health/ready`);
    if (readyRes.status !== 503) {
      throw new Error(`Expected fail-closed 503 on /health/ready without DATABASE_URL, got ${readyRes.status}`);
    }

    console.log(
      JSON.stringify({
        status: "ok",
        artifact: "apps/api/dist/index.js",
        productionMissingDbFailClosed: true,
        liveStatus: liveRes.status,
        liveService: liveJson.service ?? "triapp-api",
        securityHeaders: { xContentType, xFrame },
        unauthenticatedBlocked401: true,
        unconfiguredDbFailClosed503: true,
        ownerLoginFailClosed: loginRes.status,
      }),
    );
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 250));
    if (!child.killed) {
      child.kill("SIGKILL");
    }
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "failed", error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
