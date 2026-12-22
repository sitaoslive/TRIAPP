import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..", "..");

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

describe("Cross-Layer Connection, Zero-Conflict & Deployment Parity Audit", () => {
  const routesSrc = readFileSync(resolve(repoRoot, "apps/api/src/http/routes.ts"), "utf8");
  const actionRegSrc = readFileSync(
    resolve(repoRoot, "apps/web/src/lib/action-registry.ts"),
    "utf8",
  );
  const webClientSrc = readFileSync(resolve(repoRoot, "apps/web/src/lib/api-client.ts"), "utf8");
  const androidSrc = readFileSync(
    resolve(
      repoRoot,
      "apps/android/app/src/main/java/studio/trinityai/tri/network/TriApiClient.kt",
    ),
    "utf8",
  );
  const pyAppSrc = readFileSync(
    resolve(repoRoot, "services/python-worker/src/triapp_worker/app.py"),
    "utf8",
  );
  const renderYamlSrc = readFileSync(resolve(repoRoot, "render.yaml"), "utf8");
  const webPkgSrc = readFileSync(resolve(repoRoot, "apps/web/package.json"), "utf8");

  function collectBackendRoutes(): { routeSet: Set<string>; duplicates: string[]; pathSet: Set<string> } {
    const routeRegex = /method:\s*"(GET|POST|PUT|PATCH|DELETE)"\s*,\s*path:\s*"([^"]+)"/g;
    const routeSet = new Set<string>(["GET /health/live", "GET /health/ready"]);
    const duplicates: string[] = [];
    let match = routeRegex.exec(routesSrc);
    while (match !== null) {
      const key = `${match[1]} ${match[2]}`;
      if (routeSet.has(key)) {
        duplicates.push(key);
      }
      routeSet.add(key);
      match = routeRegex.exec(routesSrc);
    }
    const pathSet = new Set<string>([...routeSet].map((r) => r.split(" ")[1] ?? ""));
    return { routeSet, duplicates, pathSet };
  }

  it("enforces zero duplicate HTTP routes across Node API and Python worker", () => {
    const { routeSet, duplicates } = collectBackendRoutes();
    expect(duplicates).toEqual([]);
    expect(routeSet.size).toBeGreaterThanOrEqual(197);

    const pyRegex = /@app\.(get|post|put|patch|delete)\("([^"]+)"/g;
    const pyRoutes = new Set<string>();
    const pyDuplicates: string[] = [];
    let match = pyRegex.exec(pyAppSrc);
    while (match !== null) {
      const key = `${(match[1] ?? "").toUpperCase()} ${match[2]}`;
      if (pyRoutes.has(key)) {
        pyDuplicates.push(key);
      }
      pyRoutes.add(key);
      match = pyRegex.exec(pyAppSrc);
    }
    expect(pyDuplicates).toEqual([]);
    expect(pyRoutes.size).toBeGreaterThanOrEqual(12);
  });

  it("enforces zero conflicting exported class or function names across apps/api/src/modules", () => {
    const exported = new Map<string, string>();
    const conflicts: Array<{ symbol: string; files: [string, string] }> = [];

    for (const file of walkTsFiles(resolve(repoRoot, "apps/api/src/modules"))) {
      const src = readFileSync(file, "utf8");
      const re = /export\s+(?:async\s+)?(?:class|function)\s+([A-Za-z0-9_]+)/g;
      let match = re.exec(src);
      while (match !== null) {
        const sym = match[1]!;
        const existing = exported.get(sym);
        if (existing) {
          conflicts.push({ symbol: sym, files: [existing, file] });
        } else {
          exported.set(sym, file);
        }
        match = re.exec(src);
      }
    }

    expect(conflicts).toEqual([]);
    expect(exported.size).toBeGreaterThanOrEqual(68);
  });

  it("verifies every Web HQ action-registry target, Web api-client path, and Android TRI endpoint maps to a real backend route", () => {
    const { routeSet, pathSet } = collectBackendRoutes();

    // 1. Unique actionIds and valid targets in action-registry.ts
    const idRe = /actionId:\s*"([^"]+)"/g;
    const actionIds = new Set<string>();
    const duplicateActionIds: string[] = [];
    let match = idRe.exec(actionRegSrc);
    while (match !== null) {
      const id = match[1]!;
      if (actionIds.has(id)) {
        duplicateActionIds.push(id);
      }
      actionIds.add(id);
      match = idRe.exec(actionRegSrc);
    }
    expect(duplicateActionIds).toEqual([]);
    expect(actionIds.size).toBeGreaterThanOrEqual(44);

    const targetRe = /target:\s*"([^"]+)"/g;
    const brokenTargets: string[] = [];
    match = targetRe.exec(actionRegSrc);
    while (match !== null) {
      const rawTarget = match[1]!;
      const segments = rawTarget.split(/\s+\+\s+/);
      for (const seg of segments) {
        const parts = seg.trim().split(/\s+/);
        if (parts.length >= 2 && /^(GET|POST|PUT|PATCH|DELETE)$/.test(parts[0]!)) {
          const cleanPath = (parts[1] ?? "").split("?")[0];
          const key = `${parts[0]} ${cleanPath}`;
          if (!routeSet.has(key)) {
            brokenTargets.push(key);
          }
        }
      }
      match = targetRe.exec(actionRegSrc);
    }
    expect(brokenTargets).toEqual([]);

    // 2. Every Web api-client.ts path exists on backend
    const webPathRe = /\$\{normalized\}(\/(?:v1|health)\/[a-zA-Z0-9/_-]+)/g;
    const missingWebPaths: string[] = [];
    match = webPathRe.exec(webClientSrc);
    while (match !== null) {
      if (!pathSet.has(match[1]!)) {
        missingWebPaths.push(match[1]!);
      }
      match = webPathRe.exec(webClientSrc);
    }
    expect(missingWebPaths).toEqual([]);

    // 3. Every Android TriApiClient.kt path exists on backend
    const ktPathRe = /path\s*=\s*"(\/(?:v1|health)\/[a-zA-Z0-9/_-]+)(?:\?[^"]*)?"/g;
    const missingKtPaths: string[] = [];
    let ktCount = 0;
    match = ktPathRe.exec(androidSrc);
    while (match !== null) {
      ktCount += 1;
      if (!pathSet.has(match[1]!)) {
        missingKtPaths.push(match[1]!);
      }
      match = ktPathRe.exec(androidSrc);
    }
    expect(ktCount).toBeGreaterThanOrEqual(21);
    expect(missingKtPaths).toEqual([]);
  });

  it("verifies Render deployment blueprint env and port parity", () => {
    // Minimal staging blueprint (2026-12-22): one free API service;
    // worker env keys left with the worker service (Contabo runtime).
    expect(renderYamlSrc).toContain("name: trinity-api-staging");
    expect(renderYamlSrc).toContain("plan: free");
    expect(renderYamlSrc).not.toContain("TRINITY_WORKER_ID");
    expect(renderYamlSrc).not.toContain("plan: starter");
    expect(webPkgSrc).toContain("next start -H 0.0.0.0");
    expect(webPkgSrc).not.toContain("next start -p 3000");
  });

  it("verifies all 34 Section 55 revenue.* Render-native workflows are registered with zero duplicates", () => {
    const catalogSrc = readFileSync(
      resolve(repoRoot, "apps/api/src/modules/workflows/native-workflow-catalog.ts"),
      "utf8",
    );
    const idMatches = [...catalogSrc.matchAll(/workflowId:\s*"([^"]+)"/g)].map((m) => m[1]!);
    const idSet = new Set(idMatches);
    expect(idMatches.length).toBe(idSet.size);

    const requiredRevenueWorkflows = [
      "revenue.market-opportunity-discovery",
      "revenue.business-discovery",
      "revenue.prospect-normalization",
      "revenue.prospect-qualification",
      "revenue.brand-intelligence-pack",
      "revenue.acquisition-business-case",
      "revenue.creative-preview",
      "revenue.preview-quality-review",
      "revenue.private-presentation",
      "revenue.communication-eligibility",
      "revenue.outreach-draft",
      "revenue.authorized-delivery",
      "revenue.response-classification",
      "revenue.follow-up-review",
      "revenue.discovery-call-preparation",
      "revenue.discovery-call-analysis",
      "revenue.offer-selection",
      "revenue.proposal-generation",
      "revenue.checkout-preparation",
      "revenue.payment-reconciliation",
      "revenue.paid-production-activation",
      "revenue.production-mission",
      "revenue.quality-certification",
      "revenue.customer-delivery",
      "revenue.revision-management",
      "revenue.customer-feedback",
      "revenue.repeat-order-review",
      "revenue.subscription-opportunity",
      "revenue.referral-management",
      "revenue.portfolio-authorization",
      "revenue.unit-economics",
      "revenue.experiment-review",
      "revenue.daily-review",
      "revenue.strategy-improvement",
    ];
    for (const wf of requiredRevenueWorkflows) {
      expect(idSet.has(wf)).toBe(true);
    }
  });
});
