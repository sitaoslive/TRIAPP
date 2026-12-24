// Dependency-free validator for businesses/*/business.yaml
// (JSON-compatible YAML subset). Config only: no runtime, no side effects.
// Usage: node businesses/validate.mjs [businessesDir]
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const registry = JSON.parse(readFileSync(new URL("../BUSINESSES.yaml", import.meta.url), "utf8"));
export const EXPECTED_IDS = registry.businesses.filter(b => b.existing_id !== null).map(b => b.existing_id);
const registryById = new Map(registry.businesses.filter(b => b.existing_id !== null).map(b => [b.existing_id, b]));
const REQUIRED = ["schema_version","id","display_name","status","verified_as_of",
  "dependencies","brand","audience","products","offers","sales","marketing",
  "content","acquisition","customer_journey","financial_policy","automations",
  "evaluations","isolation","evidence","unknowns"];
const SECRET_RE = /(api[_-]?key|secret|password|passwd|bearer\s|private[_-]?key|access[_-]?token)\s*[:=]\s*\S+/i;

export function loadBusinesses(dir) {
  return EXPECTED_IDS.map((id) => {
    const path = join(dir, id, "business.yaml");
    if (!existsSync(path)) throw new Error(`missing ${path}`);
    return { dirId: id, raw: readFileSync(path, "utf8"),
             cfg: JSON.parse(readFileSync(path, "utf8")) };
  });
}

export function validateBusinesses(dir) {
  const errors = [];
  const entries = loadBusinesses(dir);
  const targets = new Set(), identities = new Set();
  for (const b of registry.businesses) {
    if (targets.has(b.target_id)) errors.push(`duplicate target ID ${b.target_id}`);
    targets.add(b.target_id);
    if (b.status === "template") {
      if (b.existing_id !== null || b.public_brand_id || b.config !== "businesses/templates/business.template.yaml")
        errors.push("invalid business template");
      continue;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(b.existing_id ?? "") ||
        b.config !== `businesses/${b.existing_id}/business.yaml` ||
        !b.owner_department || !b.next_gate) errors.push(`invalid registry entry ${b.target_id}`);
    for (const alias of new Set([b.existing_id, ...(b.public_brand_id ? [b.public_brand_id] : []), ...(b.legacy_aliases ?? [])])) {
      if (identities.has(alias)) errors.push(`duplicate business identity ${alias}`);
      identities.add(alias);
    }
    if (b.commercial_owner && !registryById.has(b.commercial_owner)) errors.push(`unknown commercial owner ${b.commercial_owner}`);
    if (!/^[a-z0-9-]+$/.test(b.owner_department ?? "") ||
        !existsSync(join(dir, "..", "departments", b.owner_department, "department.yaml"))) errors.push(`unknown owner department ${b.owner_department}`);
  }
  const keywords = new Map(), bizTags = new Set(), pnlTags = new Set();
  for (const { dirId, raw, cfg } of entries) {
    const at = (m) => errors.push(`${dirId}: ${m}`);
    for (const k of REQUIRED) if (!(k in cfg)) at(`missing section ${k}`);
    if (cfg.schema_version !== 1) at("schema_version must be 1");
    if (cfg.status !== registryById.get(dirId)?.status) at("registry status mismatch");
    if (cfg.id !== dirId) at(`id ${cfg.id} != directory ${dirId}`);
    if (!["active", "paused"].includes(cfg.status)) at("status must be active|paused");
    if (!cfg.audience?.primary) at("audience.primary required");
    if (!Array.isArray(cfg.customer_journey) || !cfg.customer_journey.length)
      at("customer_journey must be non-empty");
    if (!Array.isArray(cfg.evidence) || !cfg.evidence.length)
      at("evidence must be non-empty (verified facts only)");
    // Sales governance is non-negotiable in every lane.
    for (const k of ["consent_required","suppression_required",
      "exact_batch_approval_required","ai_disclosure_required",
      "fake_proof_prohibited","unconsented_outreach_prohibited"])
      if (cfg.sales?.[k] !== true) at(`sales.${k} must be true`);
    if (cfg.status === "paused" && cfg.sales?.enabled !== false)
      at("paused business must have sales.enabled=false");
    // Financial walls.
    const fin = cfg.financial_policy ?? {};
    if (fin.currency !== "USD") at("financial_policy.currency must be USD");
    if (!(fin.spend_cap_usd_per_day >= 0 && fin.spend_cap_usd_per_day <= 5))
      at("spend cap must be within USD 5/day");
    if (fin.prepaid_only !== true || fin.auto_top_up !== false)
      at("prepaid-only, no auto top-up required");
    if (!(fin.revenue_verified_usd >= 0)) at("revenue_verified_usd must be >= 0");
    // Isolation walls.
    const iso = cfg.isolation ?? {};
    if (iso.biz_tag !== `biz:${dirId}`) at("isolation.biz_tag mismatch");
    if (iso.pnl_tag !== `pnl:${dirId}`) at("isolation.pnl_tag mismatch");
    if (iso.customer_namespace !== `biz:${dirId}:`) at("customer_namespace mismatch");
    if (iso.knowledge_pack !== `businesses/${dirId}`) at("knowledge_pack mismatch");
    if (iso.blended_pnl !== false) at("blended_pnl must be false");
    for (const w of ["personal", "atome", "lex"])
      if (!iso.excluded_worlds?.includes(w)) at(`excluded_worlds missing ${w}`);
    if (bizTags.has(iso.biz_tag)) at("duplicate biz_tag"); bizTags.add(iso.biz_tag);
    if (pnlTags.has(iso.pnl_tag)) at("duplicate pnl_tag"); pnlTags.add(iso.pnl_tag);
    if (iso.keyword) {
      if (keywords.has(iso.keyword))
        at(`keyword ${iso.keyword} also owned by ${keywords.get(iso.keyword)}`);
      keywords.set(iso.keyword, dirId);
      if (cfg.marketing?.keyword !== iso.keyword)
        at("marketing.keyword must equal isolation.keyword");
    }
    // Cross-business references only via declared dependencies.
    for (const other of EXPECTED_IDS) {
      if (other === dirId) continue;
      const mentions = raw.split(other).length - 1;
      const declared = cfg.dependencies?.includes(other);
      // dependency declaration itself is one mention; any further mention
      // requires the declaration.
      if (mentions > (declared ? 1 : 0) && !declared)
        at(`references ${other} without declaring it in dependencies`);
    }
    for (const dep of cfg.dependencies ?? [])
      if (!EXPECTED_IDS.includes(dep) || dep === dirId) at(`invalid dependency ${dep}`);
    if (SECRET_RE.test(raw)) at("possible secret in config (public repo)");
    for (const p of cfg.products ?? []) {
      if (!p.id || !p.name) at("product requires id and name");
      if (p.price_usd != null && !(p.price_usd >= 0)) at(`product ${p.id} price invalid`);
    }
  }
  // No stray business directories beyond the expected lanes.
  for (const name of readdirSync(dir, { withFileTypes: true }))
    if (name.isDirectory() && !EXPECTED_IDS.includes(name.name) &&
        !["schema", "templates"].includes(name.name))
      errors.push(`unexpected directory businesses/${name.name}`);
  return { errors, count: entries.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? dirname(fileURLToPath(import.meta.url));
  const { errors, count } = validateBusinesses(dir);
  if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
  console.log(`businesses: ${count} configs valid, isolation walls intact`);
}
