/**
 * Shared, deterministic reader for npm package-lock.json (lockfileVersion 3).
 * Used by scripts/sbom-generate.mjs and scripts/license-scan.mjs so both
 * gates see exactly the same package inventory. Zero new dependencies.
 */
import { readFileSync } from "node:fs";

/**
 * @param {string} lockfilePath
 * @returns {{ root: {name: string, version: string}, packages: Array<object> }}
 * Each package: { name, version, license, resolved, integrity, dev,
 * optional, link, workspace, path }. Sorted by (name, version, path) so
 * downstream output is byte-for-byte deterministic for a given lockfile.
 */
export function readLockfilePackages(lockfilePath) {
  const lock = JSON.parse(readFileSync(lockfilePath, "utf8"));
  if (!lock || typeof lock !== "object" || !lock.packages) {
    throw new Error(`${lockfilePath}: not an npm lockfile with a packages map`);
  }
  const packages = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path === "") continue; // root project, reported separately
    const inNodeModules = path.includes("node_modules/");
    const name =
      entry.name ??
      (inNodeModules ? path.split("node_modules/").pop() : path);
    packages.push({
      name,
      version: entry.version ?? null,
      license: entry.license ?? null,
      resolved: entry.resolved ?? null,
      integrity: entry.integrity ?? null,
      dev: entry.dev === true,
      optional: entry.optional === true,
      link: entry.link === true,
      workspace: !inNodeModules,
      path,
    });
  }
  packages.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      String(a.version).localeCompare(String(b.version)) ||
      a.path.localeCompare(b.path),
  );
  return {
    root: { name: lock.name ?? "unknown", version: lock.version ?? "0.0.0" },
    packages,
  };
}

/** Third-party packages only: excludes workspace entries and link stubs. */
export function thirdPartyPackages(packages) {
  return packages.filter((p) => !p.workspace && !p.link);
}
