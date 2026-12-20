#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * TRINITY REBIRTH — Live Commissioning Readiness Verifier (`npm run commission:verify`)
 * Loads local `.env` (if present, without overriding shell env vars), checks presence of
 * required production environment variables WITHOUT ever printing secret values, validates
 * financial ceiling hygiene (TRINITY_PREPAID_ONLY & <= 500 cents/day), and reports exact
 * remaining commissioning blockers per subsystem.
 */

function loadDotEnvIfPresent() {
  const dotEnvPath = resolve(process.cwd(), ".env");
  const loaded = {};
  if (!existsSync(dotEnvPath)) {
    return loaded;
  }
  const raw = readFileSync(dotEnvPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) {
      loaded[key] = val;
    }
  }
  return loaded;
}

const dotEnv = loadDotEnvIfPresent();
const env = { ...dotEnv, ...process.env };

const GROUPS = {
  core_platform: [
    "DATABASE_URL",
    "SUPABASE_URL",
    "SUPABASE_ANON_KEY",
    "TRINITY_AUTH_TOKEN_SECRET",
    "INTERNAL_WORKER_SECRET",
  ],
  commerce_stripe: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  commercial_ghl: ["GHL_API_KEY", "GHL_LOCATION_ID", "GHL_WEBHOOK_PUBLIC_KEY"],
  prepaid_ai_providers: [
    "OMNIROUTE_BASE_URL",
    "NEOKENS_API_KEY",
    "OPENAI_API_KEY",
    "LTX_API_KEY",
    "ELEVENLABS_API_KEY",
  ],
  fulfillment_telegram: ["TELEGRAM_BOT_TOKEN"],
  render_primary_cloud: ["RENDER_API_KEY", "RENDER_WORKFLOW_SERVICE_ID"],
};

const report = {};
let totalRequired = 0;
let totalConfigured = 0;

for (const [groupName, keys] of Object.entries(GROUPS)) {
  const configured = [];
  const missing = [];
  for (const key of keys) {
    totalRequired += 1;
    const val = env[key];
    if (typeof val === "string" && val.trim().length > 0) {
      configured.push(key);
      totalConfigured += 1;
    } else {
      missing.push(key);
    }
  }
  report[groupName] = {
    status: missing.length === 0 ? "READY_FOR_LIVE_VERIFY" : "BLOCKED_MISSING_SECRETS",
    configuredCount: configured.length,
    totalCount: keys.length,
    missingKeys: missing,
  };
}

const maxDailyCents = Number(env.TRINITY_MAX_DAILY_BUDGET_CENTS ?? env.TRINITY_DAILY_CEILING_CENTS ?? "500");
const prepaidOnly = (env.TRINITY_PREPAID_ONLY ?? "true").toLowerCase() === "true";
const ceilingCompliant = prepaidOnly && Number.isFinite(maxDailyCents) && maxDailyCents > 0 && maxDailyCents <= 500;
const n8nBackupEnabled = (env.N8N_BACKUP_ENABLED ?? "false").toLowerCase() === "true";
const n8nBackupUrlConfigured = Boolean(env.N8N_BACKUP_WEBHOOK_URL?.trim());

const output = {
  status: totalConfigured === totalRequired && ceilingCompliant ? "ready_to_commission" : "owner_secrets_required",
  configuredSecrets: totalConfigured,
  totalSecretsChecked: totalRequired,
  financialCeilingCompliant: ceilingCompliant,
  prepaidOnly,
  maxDailyBudgetCents: maxDailyCents,
  renderFailoverBackup: {
    enabled: n8nBackupEnabled,
    webhookConfigured: n8nBackupUrlConfigured,
    mode: n8nBackupEnabled && n8nBackupUrlConfigured ? "ignored_zero_n8n_runtime" : "disabled_render_only",
  },
  subsystems: report,
  checkedAt: new Date().toISOString(),
};

process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
// D-007: this gate must fail when commissioning config is missing.
// `--allow-missing` is an explicit local report-only mode, never used in CI.
const allowMissing = process.argv.includes("--allow-missing");
if (!allowMissing && output.status !== "ready_to_commission") process.exit(1);
process.exit(0);
