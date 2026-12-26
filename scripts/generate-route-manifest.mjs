#!/usr/bin/env node
/**
 * Section 18: generate the canonical route manifest + OpenAPI rendering
 * from the actual route registration in apps/api/src/http/routes.ts
 * (RouteDefinition literals returned by createCoreRoutes, including the
 * revenueQuantRoutes array it spreads). Per-route auth role, workspace
 * source, idempotency and side-effect policy are derived from the handler
 * body that follows each literal; anything not provable from that body is
 * recorded as none_detected / false, never guessed.
 *
 * Usage:
 *   node scripts/generate-route-manifest.mjs           # write artifacts
 *   node scripts/generate-route-manifest.mjs --check   # fail on drift
 *
 * Artifacts: docs/contracts/route-manifest.json, docs/contracts/openapi.json
 * A contract test also compares the manifest against the runtime
 * createCoreRoutes() registration, so source/runtime drift fails tests.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES_PATH = join(ROOT, "apps/api/src/http/routes.ts");
const MANIFEST_PATH = join(ROOT, "docs/contracts/route-manifest.json");
const OPENAPI_PATH = join(ROOT, "docs/contracts/openapi.json");

const ROLE_RANK = { viewer: 1, member: 2, admin: 3, owner: 4 };

export function extractRouteManifest(source) {
  const routeRe =
    /method:\s*"(GET|POST|PUT|PATCH|DELETE)",\s*\r?\n\s*path:\s*"([^"]+)"/g;
  const matches = [...source.matchAll(routeRe)];
  const routes = matches.map((match, index) => {
    const method = match[1];
    const path = match[2];
    const bodyStart = match.index + match[0].length;
    const bodyEnd =
      index + 1 < matches.length ? matches[index + 1].index : source.length;
    const body = source.slice(bodyStart, bodyEnd);
    return describeRoute(method, path, body);
  });
  const seen = new Set();
  for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) throw new Error(`Duplicate route registration: ${key}`);
    seen.add(key);
  }
  routes.sort((a, b) =>
    a.path === b.path
      ? a.method.localeCompare(b.method)
      : a.path.localeCompare(b.path),
  );
  return {
    schemaVersion: 1,
    generatedFrom: "apps/api/src/http/routes.ts (createCoreRoutes registration)",
    routeCount: routes.length,
    routes,
  };
}

function describeRoute(method, path, body) {
  const isWebhook =
    /stripe-signature|x-wh-signature|verifyGhlEd25519WebhookSignature|ingestSignedStripePaymentWebhook/.test(
      body,
    );
  const isLogin = /verifyOwnerLogin/.test(body);
  const isSessionToken = /tokenFromRequest|refreshToken/.test(body);
  const authenticated =
    /(?<!\?\.)\bauthenticateRequest\s*\(/.test(body) || /\brqViewer\s*\(/.test(body);

  const auth = isWebhook
    ? "webhook_signature"
    : isLogin
      ? "public_credential"
      : authenticated
        ? "authenticated"
        : isSessionToken
          ? "session_token"
          : "none_detected";

  const rolesDetected = new Set();
  for (const m of body.matchAll(
    /assertWorkspaceAccess\([^)]*?"(owner|admin|member|viewer)"/g,
  )) {
    rolesDetected.add(m[1]);
  }
  if (/\brqViewer\s*\(/.test(body)) rolesDetected.add("viewer");
  if (/\brqRequireOwnerActor\s*\(/.test(body)) rolesDetected.add("owner");
  const approvalGateReferenced =
    /requireApprovalOrOwnerDirect|\brqGate\s*\(|consumeApprovalForExecution|assertApprovedForExecution/.test(
      body,
    );
  if (approvalGateReferenced) rolesDetected.add("member");
  const roles = [...rolesDetected].sort((a, b) => ROLE_RANK[a] - ROLE_RANK[b]);
  const requiredRole = roles.length ? roles[roles.length - 1] : null;

  const workspaceFromQuery =
    /requireQueryParam\(ctx\.url,\s*"workspaceId"\)/.test(body) ||
    /\brqViewer\s*\(/.test(body);
  const workspaceFromBody =
    /body\.workspaceId/.test(body) ||
    /workspaceId:\s*z\.string/.test(body) ||
    /\{\s*workspaceId[,\s}]/.test(body);
  const workspaceSource =
    workspaceFromQuery && workspaceFromBody
      ? "body_or_query"
      : workspaceFromQuery
        ? "query"
        : workspaceFromBody
          ? "body"
          : /workspaceId/.test(body)
            ? "handler_referenced"
            : "none_detected";

  const haltGateReferenced = /assertNotHalted|assertExecutionNotHalted/.test(body);
  const sideEffectPolicy =
    method === "GET"
      ? "read_only"
      : isWebhook
        ? "webhook_ingress"
        : isLogin || isSessionToken
          ? "session_mutation"
          : approvalGateReferenced
            ? "approval_or_owner_direct"
            : haltGateReferenced
              ? "halt_gated_mutation"
              : "authenticated_mutation";

  return {
    method,
    path,
    auth,
    requiredRole,
    rolesDetected: roles,
    workspaceSource,
    idempotencyKeyReferenced: /idempotencyKey/.test(body),
    sideEffectPolicy,
    approvalGateReferenced,
    haltGateReferenced,
  };
}

export function buildOpenApi(manifest) {
  const paths = {};
  for (const route of manifest.routes) {
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      operationId: `${route.method.toLowerCase()}_${route.path
        .replace(/^\//, "")
        .replace(/[^a-zA-Z0-9]+/g, "_")}`,
      summary: `${route.method} ${route.path}`,
      "x-triapp-auth": route.auth,
      "x-triapp-required-role": route.requiredRole,
      "x-triapp-workspace-source": route.workspaceSource,
      "x-triapp-idempotency-key-referenced": route.idempotencyKeyReferenced,
      "x-triapp-side-effect-policy": route.sideEffectPolicy,
      responses: {
        "2XX": {
          description:
            "Handler-defined success body (per-route response schema is not fabricated in this generated contract).",
          content: { "application/json": { schema: { type: "object" } } },
        },
        default: {
          description: "PublicErrorEnvelope",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PublicErrorEnvelope" },
            },
          },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "TRIAPP API (generated route contract)",
      version: "0.1.0",
      description:
        `Generated from ${manifest.generatedFrom}. ${manifest.routeCount} routes. ` +
        "Regenerate with: node scripts/generate-route-manifest.mjs",
    },
    paths,
    components: {
      schemas: {
        PublicErrorEnvelope: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message", "requestId"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" },
                retryable: { type: "boolean" },
                details: { type: "object" },
              },
            },
          },
        },
      },
    },
  };
}

export function renderArtifacts(source) {
  const manifest = extractRouteManifest(source);
  return {
    manifest,
    manifestJson: `${JSON.stringify(manifest, null, 2)}\n`,
    openApiJson: `${JSON.stringify(buildOpenApi(manifest), null, 2)}\n`,
  };
}

function main() {
  const check = process.argv.includes("--check");
  const source = readFileSync(ROUTES_PATH, "utf8");
  const { manifest, manifestJson, openApiJson } = renderArtifacts(source);
  if (check) {
    const drift = [];
    for (const [path, expected] of [
      [MANIFEST_PATH, manifestJson],
      [OPENAPI_PATH, openApiJson],
    ]) {
      const actual = existsSync(path) ? readFileSync(path, "utf8") : null;
      if (actual !== expected) drift.push(path);
    }
    if (drift.length) {
      console.error(
        `Route contract drift in: ${drift.join(", ")}. ` +
          "Regenerate with: node scripts/generate-route-manifest.mjs",
      );
      process.exit(1);
    }
    console.log(`Route contract OK: ${manifest.routeCount} routes, no drift.`);
    return;
  }
  mkdirSync(dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, manifestJson);
  writeFileSync(OPENAPI_PATH, openApiJson);
  console.log(
    `Wrote ${manifest.routeCount} routes to docs/contracts/route-manifest.json and docs/contracts/openapi.json`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
