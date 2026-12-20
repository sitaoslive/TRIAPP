import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const projectRoot = resolve(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(resolve(projectRoot, path), "utf8");

it("keeps pull-request CI credential-free and retains strict manual main-only commissioning", () => {
  const ci = read(".github/workflows/ci.yml");
  expect(ci).toContain("npm run test:coverage");
  expect(ci).toContain("npm run deploy:preflight");
  expect(ci).not.toMatch(/\$\{\{\s*secrets\./);
  expect(ci).not.toMatch(/- run: npm run commission:verify/);
  const workflow = read(".github/workflows/production-commissioning.yml");
  expect(workflow).toContain("workflow_dispatch:");
  expect(workflow).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule):/m);
  expect(workflow).toContain('test "$REQUESTED_REF" = "refs/heads/main"');
  expect(workflow).toContain("needs: validate-ref");
  expect(workflow).toContain("if: github.ref == 'refs/heads/main'");
  expect(workflow).toContain("environment: production-commissioning");
  expect(workflow).toContain("run: npm run commission:verify");
  expect(workflow).not.toMatch(/continue-on-error|\|\|\s*true|deployHook|deploy-hook/);
  const script = read("scripts/commission-verify.mjs");
  const groupDefinition = script.slice(script.indexOf("const GROUPS ="), script.indexOf("const report ="));
  const required = [...groupDefinition.matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map(m => m[1]);
  expect(required).toHaveLength(25);
  for (const key of required) expect(workflow).toContain(key + ": ${{ secrets." + key + " }}");
  const blueprint = read("render.yaml");
  expect(blueprint.match(/^    autoDeployTrigger: "off"$/gm)).toHaveLength(4);
  expect(blueprint).not.toMatch(/^    autoDeploy:/m);
});
