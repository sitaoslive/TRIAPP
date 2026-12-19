#!/usr/bin/env node
/**
 * TRINITY REBIRTH — Live Commissioning Readiness Verifier (`npm run commission:verify`)
 * Checks presence of required production environment variables WITHOUT ever printing secret values,
 * validates financial ceiling hygiene (TRINITY_PREPAID_ONLY & <= 500 cents/day), and reports
 * exact remaining commissioning blockers per subsystem.
 */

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
};

const env = process.env;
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

const maxDailyCents = Number(env.TRINITY_MAX_DAILY_BUDGET_CENTS ?? "500");
const prepaidOnly = (env.TRINITY_PREPAID_ONLY ?? "true").toLowerCase() === "true";
const ceilingCompliant = prepaidOnly && Number.isFinite(maxDailyCents) && maxDailyCents > 0 && maxDailyCents <= 500;

const output = {
  status: totalConfigured === totalRequired && ceilingCompliant ? "ready_to_commission" : "owner_secrets_required",
  configuredSecrets: totalConfigured,
  totalSecretsChecked: totalRequired,
  financialCeilingCompliant: ceilingCompliant,
  prepaidOnly,
  maxDailyBudgetCents: maxDailyCents,
  subsystems: report,
  checkedAt: new Date().toISOString(),
};

process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
process.exit(0);
