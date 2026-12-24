#!/usr/bin/env node
// Blueprint V5 conformance: every blueprint area must map to existing
// native TRIAPP paths (no empty scaffolding, no duplicate runtimes),
// excluded businesses must never appear, dispositions must be honest.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] || process.cwd();
const regPath = join(root, "docs/enterprise/blueprint-conformance.json");
const reg = JSON.parse(readFileSync(regPath, "utf8"));
const DISPOSITIONS = new Set(["retain", "partial", "register-only", "external-lane-pr103", "external-lane-blueprint", "missing"]);
const errors = [];
const seen = new Set();
for (const area of reg.areas) {
  if (seen.has(area.id)) errors.push(`duplicate area ${area.id}`);
  seen.add(area.id);
  if (!DISPOSITIONS.has(area.disposition)) errors.push(`${area.id}: bad disposition ${area.disposition}`);
  if (!area.nativePaths?.length) errors.push(`${area.id}: no native paths (placeholder)`);
  for (const p of area.nativePaths ?? []) {
    if (/atome|lex|personal/i.test(p)) errors.push(`${area.id}: excluded business path ${p}`);
    if (!existsSync(join(root, p))) errors.push(`${area.id}: native path missing ${p}`);
  }
}
for (const ex of ["atome", "lex", "personal"]) {
  if (!reg.excluded?.includes(ex)) errors.push(`excluded list missing ${ex}`);
}
const counts = {};
for (const a of reg.areas) counts[a.disposition] = (counts[a.disposition] ?? 0) + 1;
const result = { ok: errors.length === 0, areas: reg.areas.length, counts, errors };
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
