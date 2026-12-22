#!/usr/bin/env node
/**
 * Deterministic CycloneDX-lite SBOM generator (Layer 5 quality gates,
 * 2026-12-22). Reads package-lock.json only — no network, no new deps.
 *
 * Usage:
 *   node scripts/sbom-generate.mjs [--out <path>] [--lockfile <path>]
 *   node scripts/sbom-generate.mjs --check [--out <path>] [--lockfile <path>]
 *
 * Default output: docs/security/sbom.cdx.json. Output is deterministic for
 * a given lockfile (sorted components, no timestamp/serial), so the
 * committed SBOM can be drift-checked in CI with --check. It contains only
 * public registry metadata (name/version/license/resolved URL/integrity
 * hash) — never credentials.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readLockfilePackages, thirdPartyPackages } from "./lib/lockfile-packages.mjs";

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const lockfilePath = resolve(argValue("--lockfile", "package-lock.json"));
const outPath = resolve(argValue("--out", "docs/security/sbom.cdx.json"));
const checkOnly = process.argv.includes("--check");

function purl(name, version) {
  const encoded = name.startsWith("@")
    ? `%40${name.slice(1).replace("/", "/")}`
    : name;
  return `pkg:npm/${encoded}@${version}`;
}

function sha512Hex(integrity) {
  if (!integrity || !integrity.startsWith("sha512-")) return null;
  return Buffer.from(integrity.slice("sha512-".length), "base64").toString("hex");
}

export function buildSbom(lockfile) {
  const { root, packages } = readLockfilePackages(lockfile);
  const components = thirdPartyPackages(packages).map((p) => {
    const component = {
      type: "library",
      "bom-ref": purl(p.name, p.version),
      name: p.name,
      version: p.version,
      purl: purl(p.name, p.version),
      scope: p.dev ? "optional" : "required",
      licenses: [{ expression: p.license ?? "NOASSERTION" }],
      properties: [
        { name: "triapp:dev", value: String(p.dev) },
        { name: "triapp:optional", value: String(p.optional) },
        { name: "triapp:lockfile-path", value: p.path },
      ],
    };
    const hash = sha512Hex(p.integrity);
    if (hash) component.hashes = [{ alg: "SHA-512", content: hash }];
    if (p.resolved) {
      component.externalReferences = [{ type: "distribution", url: p.resolved }];
    }
    return component;
  });
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      tools: [{ vendor: "TRIAPP", name: "scripts/sbom-generate.mjs", version: "1" }],
      component: {
        type: "application",
        "bom-ref": `pkg:npm/${root.name}@${root.version}`,
        name: root.name,
        version: root.version,
      },
      properties: [
        { name: "triapp:generated-from", value: "package-lock.json" },
        { name: "triapp:deterministic", value: "true (no timestamp; sorted)" },
        { name: "triapp:component-count", value: String(components.length) },
      ],
    },
    components,
  };
}

const rendered = `${JSON.stringify(buildSbom(lockfilePath), null, 2)}\n`;

if (checkOnly) {
  if (!existsSync(outPath)) {
    console.error(`SBOM missing: ${outPath} (run: npm run sbom:generate)`);
    process.exit(1);
  }
  if (readFileSync(outPath, "utf8") !== rendered) {
    console.error(`SBOM drift: ${outPath} does not match package-lock.json (run: npm run sbom:generate)`);
    process.exit(1);
  }
  const count = JSON.parse(rendered).components.length;
  console.log(JSON.stringify({ status: "ok", check: "sbom", components: count, drift: false }));
} else {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, rendered);
  const count = JSON.parse(rendered).components.length;
  console.log(JSON.stringify({ status: "ok", wrote: outPath, components: count }));
}
