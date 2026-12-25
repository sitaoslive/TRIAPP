import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { validateBusinesses } from "../businesses/validate.mjs";
import { validateDna } from "../businesses/validate-dna.mjs";
const root = new URL("..", import.meta.url).pathname;
const readJsonYaml = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
export function verifyMasterStructure() {
  const errors = [];
  for (const f of ["CAPABILITIES.yaml","OWNERSHIP.yaml","BUSINESSES.yaml","SKILLS.yaml","INTEGRATIONS.yaml","SYSTEM_MAP.md","AUDIT_INDEX.md","ENTERPRISE_SPEC.md","CLAUDE.md","MUSE.md","JARVIS.md","RECOVERY.md"])
    if (!existsSync(join(root, f))) errors.push(`missing ${f}`);
  const depts = readdirSync(join(root, "departments"));
  if (depts.length !== 20) errors.push(`departments ${depts.length} != 20`);
  const deptAgents = new Map();
  for (const d of depts) {
    const cfg = readJsonYaml(`departments/${d}/department.yaml`);
    if (cfg.id !== d) errors.push(`department id mismatch ${d}`);
    if (!cfg.mission || !cfg.kpis?.length || !cfg.hard_gate) errors.push(`department incomplete ${d}`);
    for (const m of cfg.implementation_modules) if (!existsSync(join(root, m))) errors.push(`module missing ${m}`);
    for (const a of cfg.agents) {
      if (deptAgents.has(a)) errors.push(`duplicate department assignment for agent ${a}`);
      deptAgents.set(a, d);
    }
  }
  const reg = readJsonYaml("intelligence/agents/registry.yaml");
  if (reg.agents.length !== 123) errors.push(`agents ${reg.agents.length} != 123`);
  if (new Set(reg.agents.map((a) => a.id)).size !== 123) errors.push("duplicate agent ids");
  for (const a of reg.agents) if (deptAgents.get(a.id) !== a.department) errors.push(`agent department mismatch ${a.id}`);
  for (const id of deptAgents.keys()) if (!reg.agents.some(a => a.id === id)) errors.push(`unregistered department agent ${id}`);
  // Phase 2: differentiated packs, no placeholders/templating.
  const missions = new Set(reg.agents.map((a) => a.mission));
  const deliverables = new Set(reg.agents.map((a) => a.deliverable));
  if (missions.size !== reg.agents.length) errors.push("templated agent missions");
  if (deliverables.size !== reg.agents.length) errors.push("templated agent deliverables");
  for (const a of reg.agents) {
    if (a.status === "planned" || a.pack === "pending_differentiated_authoring") errors.push(`placeholder pack ${a.id}`);
    if (!a.mission || !a.deliverable || !a.kpi || !a.hard_gate) errors.push(`incomplete pack ${a.id}`);
    if (!a.evaluation?.producer_never_scorer) errors.push(`self-certification allowed ${a.id}`);
  }
  const biz = readJsonYaml("BUSINESSES.yaml");
  for (const b of biz.businesses) if (!existsSync(join(root, b.config))) errors.push(`business config missing ${b.config}`);
  errors.push(...validateBusinesses(join(root, "businesses")).errors, ...validateDna(join(root, "businesses")));
  const caps = readJsonYaml("CAPABILITIES.yaml");
  if (new Set(caps.modules.map(m => m.id)).size !== caps.modules.length) errors.push("duplicate capability id");
  if (new Set(caps.modules.map(m => m.path)).size !== caps.modules.length) errors.push("duplicate capability module path");
  for (const m of caps.modules) if (!existsSync(join(root, m.path))) errors.push(`capability module missing ${m.path}`);
  const skills = readJsonYaml("SKILLS.yaml");
  if (skills.license_permitted_bodies + skills.manifest_only !== skills.total) errors.push("skills license arithmetic");
  return { ok: errors.length === 0, errors, departments: depts.length, agents: reg.agents.length, modules: caps.modules.length };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const r = verifyMasterStructure();
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
