#!/usr/bin/env node
// One fail-closed structural verifier for the native blueprint registry.
// Structural mapping is not proof of an implemented or live capability.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const DISPOSITIONS = ["retain", "partial", "register-only", "missing"];
const WALLED = new Set(["atome", "lex", "personal"]);
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonempty = (v) => typeof v === "string" && v.trim().length > 0;
function validateRegistry(reg) {
  if (!isRecord(reg) || reg.version !== 1 || !nonempty(reg.blueprint) || !nonempty(reg.rule)
    || !Array.isArray(reg.excluded) || !reg.excluded.every(nonempty)
    || !Array.isArray(reg.areas) || reg.areas.length === 0) return ["invalid registry envelope"];
  return reg.areas.flatMap((area, i) => !isRecord(area)
    || typeof area.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(area.id)
    || !DISPOSITIONS.includes(area.disposition)
    || !Array.isArray(area.nativePaths) || !area.nativePaths.every(nonempty)
    ? [`areas.${i}: invalid area schema or disposition`] : []);
}

const inside = (root, target) => {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};
const walled = (p) => p.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .split(/[^a-z0-9]+/).some((segment) => WALLED.has(segment));

export function verifyBlueprintConformance(root = process.cwd()) {
  const errors = [];
  const counts = Object.fromEntries(DISPOSITIONS.map((d) => [d, 0]));
  try {
    root = realpathSync(root);
    const reg = JSON.parse(readFileSync(join(root, "docs/enterprise/blueprint-conformance.json"), "utf8"));
    const validation = validateRegistry(reg);
    if (validation.length) return { ok: false, areas: 0, counts, mappedAreas: 0, errors: validation };
    for (const ex of WALLED) if (!reg.excluded.includes(ex)) errors.push(`excluded list missing ${ex}`);
    const seen = new Set();
    let mappedAreas = 0;
    for (const area of reg.areas) {
      const before = errors.length;
      if (seen.has(area.id)) errors.push(`duplicate area ${area.id}`);
      seen.add(area.id);
      counts[area.disposition]++;
      if (area.disposition === "missing" && area.nativePaths.length) errors.push(`${area.id}: missing area cannot claim native paths`);
      if (area.disposition !== "missing" && !area.nativePaths.length) errors.push(`${area.id}: no native paths`);
      const paths = new Set();
      for (const p of area.nativePaths) {
        if (p !== p.trim() || p.includes("\\") || p.split("/").some((s) => !s || s === "." || s === "..") || isAbsolute(p)) {
          errors.push(`${area.id}: noncanonical native path`);
          continue;
        }
        if (paths.has(p)) errors.push(`${area.id}: duplicate native path ${p}`);
        paths.add(p);
        const target = resolve(root, p);
        if (!inside(root, target) || !existsSync(target)) { errors.push(`${area.id}: native path missing or outside root ${p}`); continue; }
        const physical = realpathSync(target);
        if (!inside(root, physical)) errors.push(`${area.id}: native path escapes repository ${p}`);
        if (walled(p) || walled(relative(root, physical))) errors.push(`${area.id}: excluded business path ${p}`);
      }
      if (area.nativePaths.length && errors.length === before) mappedAreas++;
    }
    return { ok: errors.length === 0, areas: reg.areas.length, counts, mappedAreas, errors };
  } catch (error) {
    return { ok: false, areas: 0, counts, mappedAreas: 0, errors: [error instanceof Error ? error.message : String(error)] };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = verifyBlueprintConformance(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
