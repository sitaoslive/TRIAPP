// Dependency-free Business DNA validator: 17 files per business, isolation,
// budget caps, channel contracts. Usage: node businesses/validate-dna.mjs [dir]
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
export const DNA_FILES = ["business.yaml","strategy.yaml","economics.yaml","brand.yaml","audience.yaml","offers.yaml","channels.yaml","customer-journey.yaml","workforce.yaml","integrations.yaml","permissions.yaml","budget.yaml","objectives.yaml","experiments.yaml","quality-standards.yaml","operating-procedures.yaml","lifecycle.yaml"];
export const BUSINESS_IDS = ["trinity-studio","trinity-to-start","trinity-action-lab","affiliate-highlevel","affiliate-beehiiv","the-unqualified","petwise","telegram-course"];
const SECRET_RE = /(api[_-]?key|secret|password|passwd|bearer\s|private[_-]?key|access[_-]?token)\s*[:=]\s*\S+/i;
export function validateDna(dir) {
  const errors = [];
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
    const perms = docs["permissions.yaml"];
    for (const w of ["personal","atome","lex"]) {
      if (!perms?.excluded_worlds?.includes(w)) errors.push(`${id}: permissions must exclude ${w}`);
    }
    const budget = docs["budget.yaml"];
    if (budget && (budget.spend_cap_usd_per_day > 5 || budget.prepaid_only !== true || budget.auto_top_up !== false)) {
      errors.push(`${id}: budget violates USD 5/day prepaid no-auto-topup`);
    }
    const channels = docs["channels.yaml"]?.channels ?? [];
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
