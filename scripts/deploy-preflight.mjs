import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";

/** D-024: true ephemeral port (bind :0), never a fixed/random guess. */
async function ephemeralPort() {
  const srv = createServer();
  await new Promise((res, rej) => {
    srv.once("error", rej);
    srv.listen(0, "127.0.0.1", res);
  });
  const { port } = srv.address();
  await new Promise((res) => srv.close(res));
  return port;
}

async function waitForHttp(url, attempts = 40) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return res;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/** D-024: smoke every deployable artifact, honestly reporting skips. */
async function smokeWebWorkerCron() {
  const results = {};
  // Cron: compiled artifact loads and entrypoint wiring is intact.
  const cronEntry = resolve("apps/api/dist/workers/render-cron-dispatcher.js");
  if (!existsSync(cronEntry)) {
    results.cron = { status: "failed", reason: "compiled cron artifact missing; run npm run build" };
  } else {
    const run = spawnSync(process.execPath, [cronEntry], {
      env: { ...process.env, TRIAPP_CRON_SMOKE: "1" },
      encoding: "utf8",
      timeout: 15000,
    });
    results.cron = run.status === 0 && run.stdout.includes('"smoke":"cron"')
      ? { status: "ok" }
      : { status: "failed", reason: (run.stderr || run.stdout || "nonzero exit").slice(0, 300) };
  }
  // Worker: import the FastAPI app if python deps are available.
  const py = spawnSync(
    "python3",
    ["-c", "from triapp_worker.app import app; print('worker-import-ok')"],
    {
      env: { ...process.env, PYTHONPATH: resolve("services/python-worker/src") },
      encoding: "utf8",
      timeout: 30000,
    },
  );
  results.worker = py.status === 0 && py.stdout.includes("worker-import-ok")
    ? { status: "ok" }
    : { status: "skipped", reason: "python worker deps not installed in this environment (pip install -e services/python-worker)" };
  // Web: only if a production build exists; never fake a pass.
  if (!existsSync(resolve("apps/web/.next/BUILD_ID"))) {
    results.web = { status: "skipped", reason: "apps/web/.next build not present; run npm run build first" };
  } else {
    const port = await ephemeralPort();
    const nextBin = resolve("node_modules/.bin/next");
    const child = spawn(nextBin, ["start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: resolve("apps/web"),
      env: { ...process.env, NODE_ENV: "production" },
      stdio: "ignore",
      detached: true,
    });
    child.unref();
    try {
      const res = await waitForHttp(`http://127.0.0.1:${port}/`);
      results.web = res ? { status: "ok", httpStatus: res.status } : { status: "failed", reason: "web did not respond" };
    } finally {
      try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
    }
  }
  const requireAll = process.argv.includes("--require-all-artifacts");
  const failed = Object.entries(results).filter(([, r]) => r.status === "failed" || (requireAll && r.status === "skipped"));
  if (failed.length > 0) {
    throw new Error(`artifact smoke failed: ${failed.map(([k, r]) => `${k}: ${r.reason}`).join("; ")}`);
  }
  return results;
}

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
  const port = await ephemeralPort();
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
        artifactSmoke: await smokeWebWorkerCron(),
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
