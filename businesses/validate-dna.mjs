// Dependency-free Business DNA validator: 17 files per business, isolation,
// budget caps, channel contracts. Usage: node businesses/validate-dna.mjs [dir]
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
export const DNA_FILES = ["business.yaml","strategy.yaml","economics.yaml","brand.yaml","audience.yaml","offers.yaml","channels.yaml","customer-journey.yaml","workforce.yaml","integrations.yaml","permissions.yaml","budget.yaml","objectives.yaml","experiments.yaml","quality-standards.yaml","operating-procedures.yaml","lifecycle.yaml"];
import { EXPECTED_IDS } from "./validate.mjs";
export const BUSINESS_IDS = EXPECTED_IDS;
const SECRET_RE = /(api[_-]?key|secret|password|passwd|bearer\s|private[_-]?key|access[_-]?token)\s*[:=]\s*\S+/i;
export function validateDna(dir) {
  const errors = [];
  const seenSkus = new Set();
  const productNames = new Map();
  const normalizedName = name => name.normalize("NFKC").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  for (const id of BUSINESS_IDS) {
    const docs = {};
    for (const file of DNA_FILES) {
      const path = join(dir, id, file);
      if (!existsSync(path)) { errors.push(`${id}: missing ${file}`); continue; }
      const raw = readFileSync(path, "utf8");
      if (SECRET_RE.test(raw)) errors.push(`${id}: ${file} secret-like value`);
      try { docs[file] = JSON.parse(raw); } catch { errors.push(`${id}: ${file} not JSON-compatible YAML`); continue; }
      if (file === "business.yaml") {
        if (docs[file].id !== id) errors.push(`${id}: business.yaml id mismatch`);
      } else {
        if (docs[file].business_id !== id) errors.push(`${id}: ${file} business_id mismatch`);
        if (docs[file].dna_file !== file) errors.push(`${id}: ${file} dna_file mismatch`);
      }
    }
    const draftProducts = docs["offers.yaml"]?.draft_products ?? [];
    if (!Array.isArray(draftProducts)) errors.push(`${id}: draft_products must be an array`);
    else for (const p of draftProducts) {
      if (!p || typeof p.sku !== "string" || !p.sku.startsWith(id + ":") || seenSkus.has(p.sku)) {
        errors.push(`${id}: invalid or duplicate draft SKU`); continue;
      }
      seenSkus.add(p.sku);
      if (!p.name?.trim() || !p.product_type || p.currency !== "USD" ||
          p.status !== "draft" || p.activation_allowed !== false ||
          p.provider_product_ref !== null || p.delivery_artifact_ref !== null) {
        errors.push(`${id}: ${p.sku} draft cannot grant live activation or provider binding`);
      }
      for (const amount of [p.proposed_price_minor, p.proposed_price_max_minor]) {
        if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) {
          errors.push(`${id}: ${p.sku} invalid proposed price`);
        }
      }
      if (p.proposed_price_max_minor !== null &&
          (p.proposed_price_minor === null || p.proposed_price_max_minor < p.proposed_price_minor)) {
        errors.push(`${id}: ${p.sku} invalid price range`);
      }
      if (p.attribution_brand && !BUSINESS_IDS.includes(p.attribution_brand)) {
        errors.push(`${id}: ${p.sku} unknown attribution brand`);
      }
    }
    const perms = docs["permissions.yaml"];
    for (const w of ["personal","atome","lex"]) {
      if (!perms?.excluded_worlds?.includes(w)) errors.push(`${id}: permissions must exclude ${w}`);
    }
    const budget = docs["budget.yaml"];
    if (budget && (!Number.isFinite(budget.spend_cap_usd_per_day) || budget.spend_cap_usd_per_day < 0 || budget.spend_cap_usd_per_day > 5 || budget.prepaid_only !== true || budget.auto_top_up !== false)) {
      errors.push(`${id}: budget violates USD 5/day prepaid no-auto-topup`);
    }
    const manifest = docs["business.yaml"];
    const offers = docs["offers.yaml"];
    const checkName = p => {
      if (typeof p.name !== "string" || !p.name.trim()) return;
      const key = normalizedName(p.name);
      if (productNames.has(key)) errors.push(`${id}: duplicate normalized product name ${p.name} (already registered under ${productNames.get(key)})`);
      productNames.set(key, id);
    };
    for (const p of [...(manifest?.products ?? []), ...(Array.isArray(draftProducts) ? draftProducts : [])]) checkName(p);
    for (const field of ["products", "offers"]) {
      if (JSON.stringify(manifest?.[field]) !== JSON.stringify(offers?.[field])) errors.push(`${id}: existing ${field} mirror differs from business.yaml`);
    }
    if (manifest?.status !== docs["lifecycle.yaml"]?.status) errors.push(`${id}: lifecycle status mismatch`);
    if (budget?.spend_cap_usd_per_day !== manifest?.financial_policy?.spend_cap_usd_per_day) errors.push(`${id}: budget cap mismatch`);
    const workforce = docs["workforce.yaml"]?.departments;
    if (!Array.isArray(workforce) || workforce.length === 0 || new Set(workforce).size !== workforce.length) {
      errors.push(`${id}: workforce must reference unique departments`);
    } else for (const dept of workforce) {
      if (typeof dept !== "string" || !/^[a-z0-9-]+$/.test(dept) ||
          !existsSync(join(dir, "..", "departments", dept, "department.yaml"))) errors.push(`${id}: unknown workforce department ${dept}`);
    }
    const channels = docs["channels.yaml"]?.channels ?? [];
    if (new Set(channels.map(c => c.channel)).size !== channels.length) errors.push(`${id}: duplicate channel contract`);
    if (channels.length === 0) errors.push(`${id}: no channel contracts`);
    for (const c of channels) {
      for (const f of ["channel","purpose","audience","objective","conversionDestination"]) {
        if (!c[f]?.trim()) errors.push(`${id}: channel ${c.channel ?? "?"} missing ${f}`);
      }
      if (["whatsapp","email","telegram"].includes(c.channel) && c.consentRequired !== true) {
        errors.push(`${id}: ${c.channel} must be consent-required`);
      }
    }
  }
  return errors;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? dirname(fileURLToPath(import.meta.url));
  const errors = validateDna(dir);
  if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
  console.log(`business DNA ok: ${BUSINESS_IDS.length} businesses x ${DNA_FILES.length} files`);
}
