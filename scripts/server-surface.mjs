#!/usr/bin/env node
/** Canonical inventory of HTTP paths handled directly by server.ts.
 * Route-manifest/OpenAPI covers createCoreRoutes() only; this artifact
 * prevents root/health/Jarvis-static/setup/metrics paths from becoming an
 * unclassified second surface. --check fails if server.ts gains/removes a
 * direct path literal without updating the classified inventory below. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_PATH = join(ROOT, "apps/api/src/http/server.ts");
const ARTIFACT_PATH = join(ROOT, "docs/contracts/server-surface.json");

export const SERVER_SURFACE = [
  { methods: ["GET", "HEAD"], path: "/", auth: "public_identity", data: "service identity and pointers only" },
  { methods: ["GET"], path: "/health/live", auth: "public_probe", data: "liveness, version, uptime, commit SHA" },
  { methods: ["GET"], path: "/healthz", auth: "public_probe", data: "liveness alias" },
  { methods: ["GET"], path: "/health", auth: "public_probe", data: "liveness alias" },
  { methods: ["GET"], path: "/health/ready", auth: "public_probe", data: "database/owner-provisioned/rate-limit readiness booleans and commit SHA" },
  { methods: ["GET", "HEAD"], path: "/jarvis", auth: "public_static_shell", data: "Jarvis PWA shell; data APIs remain authenticated" },
  { methods: ["GET", "HEAD"], path: "/jarvis/", auth: "public_static_shell", data: "Jarvis PWA shell; data APIs remain authenticated" },
  { methods: ["GET", "HEAD"], path: "/jarvis/index.html", auth: "public_static_shell", data: "Jarvis PWA shell; data APIs remain authenticated" },
  { methods: ["GET", "HEAD"], path: "/jarvis/manifest.webmanifest", auth: "public_static_shell", data: "PWA manifest" },
  { methods: ["GET", "HEAD"], path: "/jarvis/sw.js", auth: "public_static_shell", data: "service worker; API responses are not cached" },
  { methods: ["GET", "HEAD"], path: "/jarvis/icon.svg", auth: "public_static_shell", data: "icon" },
  { methods: ["GET", "HEAD"], path: "/jarvis/icon-192.png", auth: "public_static_shell", data: "icon" },
  { methods: ["GET", "HEAD"], path: "/jarvis/icon-512.png", auth: "public_static_shell", data: "icon" },
  { methods: ["GET"], path: "/setup/owner-password-hash", auth: "conditional_setup", data: "client-side hash helper only while owner hash is unprovisioned; 404 thereafter" },
  { methods: ["GET"], path: "/metrics", auth: "internal_worker_secret", data: "metrics; fail-closed 503 when token unconfigured" },
  { methods: ["OPTIONS"], path: "*", auth: "cors_preflight", data: "no application data" },
];

export function extractDirectServerPaths(source) {
  // Rate-limit classification mentions core-route paths before dispatch;
  // direct handlers begin at the OPTIONS preflight branch.
  const dispatchStart = source.indexOf('if (method === "OPTIONS")');
  if (dispatchStart < 0) throw new Error("server dispatch start not found");
  const dispatch = source.slice(dispatchStart);
  const paths = new Set();
  for (const match of dispatch.matchAll(/\bpath\s*===\s*"([^"]+)"/g)) paths.add(match[1]);
  return [...paths].sort();
}

export function renderServerSurface(source) {
  const directPaths = extractDirectServerPaths(source);
  const classifiedPaths = SERVER_SURFACE.map((entry) => entry.path)
    .filter((path) => path !== "*")
    .sort();
  const missing = directPaths.filter((path) => !classifiedPaths.includes(path));
  const stale = classifiedPaths.filter((path) => !directPaths.includes(path));
  if (missing.length || stale.length) {
    throw new Error(
      `server surface drift: unclassified=${missing.join(",") || "none"} stale=${stale.join(",") || "none"}`,
    );
  }
  if (!/method === "OPTIONS"/.test(source)) {
    throw new Error("server surface drift: OPTIONS preflight handler missing");
  }
  return `${JSON.stringify({
    schemaVersion: 1,
    generatedFrom: "apps/api/src/http/server.ts direct handlers",
    scopeNote: "createCoreRoutes() paths are inventoried separately in docs/contracts/route-manifest.json",
    routeCount: SERVER_SURFACE.length,
    routes: SERVER_SURFACE,
  }, null, 2)}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rendered = renderServerSurface(readFileSync(SERVER_PATH, "utf8"));
  if (process.argv.includes("--check")) {
    const current = existsSync(ARTIFACT_PATH) ? readFileSync(ARTIFACT_PATH, "utf8") : "";
    if (current !== rendered) {
      console.error("server-surface drift: run npm run server-surface:write");
      process.exit(1);
    }
    console.log(JSON.stringify({ status: "ok", serverSurfaceRoutes: SERVER_SURFACE.length }));
  } else {
    writeFileSync(ARTIFACT_PATH, rendered);
    console.log(JSON.stringify({ status: "written", serverSurfaceRoutes: SERVER_SURFACE.length }));
  }
}
