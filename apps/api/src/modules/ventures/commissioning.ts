import { AppError, BudgetPolicyError, ValidationError } from "../../errors/app-error.js";

/**
 * TRINITY VENTURES credential commissioning (2026-12-22 layer):
 * ACA, DataForSEO and Google Search Console readiness wiring.
 *
 * Hard invariants:
 *  - Fail-closed: unconfigured or disabled providers are never ready
 *    and this module performs ZERO network calls, ever. Readiness is
 *    computed from configuration presence only.
 *  - Status output contains configured yes/no and metadata only —
 *    secret values are never echoed, logged or returned.
 *  - DataForSEO has no scoped keys (Basic login/password only), so
 *    spend is gated by daily/monthly caps that default to 0 = blocked.
 *    Per-call estimates must be authorized before any paid call.
 *  - ACA outbound stays disabled regardless of credentials present;
 *    MCP OAuth is preferred (no stored secret), drafts staged for
 *    human review, activation never via connector.
 *  - GSC is read-only: service account + webmasters.readonly scope +
 *    Restricted property grant, never Owner.
 *  - Secrets live only in server secret stores (Render/Supabase),
 *    never in git or chat. .env.example carries placeholders only.
 */

export type CommissioningProviderId = "aca" | "dataforseo" | "gsc";

export interface CommissioningEnv {
  ACA_ENABLED?: boolean | undefined;
  ACA_BASE_URL?: string | undefined;
  ACA_API_KEY?: string | undefined;
  ACA_MCP_URL?: string | undefined;
  ACA_WORKSPACE_ID?: string | undefined;
  ACA_OUTBOUND_ENABLED?: boolean | undefined;
  DATAFORSEO_LOGIN?: string | undefined;
  DATAFORSEO_PASSWORD?: string | undefined;
  /** USD caps; default 0 = all paid calls blocked. */
  DATAFORSEO_DAILY_CAP_USD?: number | undefined;
  DATAFORSEO_MONTHLY_CAP_USD?: number | undefined;
  GSC_ENABLED?: boolean | undefined;
  GSC_PROPERTY?: string | undefined;
  GSC_SERVICE_ACCOUNT_EMAIL?: string | undefined;
  GSC_SERVICE_ACCOUNT_PRIVATE_KEY?: string | undefined;
}

export interface ProviderCommissioningStatus {
  provider: CommissioningProviderId;
  enabled: boolean;
  configured: boolean;
  ready: boolean;
  authMode: string;
  outboundEnabled: false;
  blockers: string[];
  guidance: string[];
}

function present(v: string | undefined): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

export function acaCommissioningStatus(env: CommissioningEnv): ProviderCommissioningStatus {
  const enabled = env.ACA_ENABLED === true;
  const oauthReady = present(env.ACA_MCP_URL) && present(env.ACA_WORKSPACE_ID);
  const tokenReady = present(env.ACA_API_KEY) && present(env.ACA_WORKSPACE_ID);
  const configured = oauthReady || tokenReady;
  const blockers: string[] = [];
  if (!enabled) blockers.push("ACA_ENABLED is false");
  if (!present(env.ACA_WORKSPACE_ID)) blockers.push("ACA_WORKSPACE_ID not configured");
  if (!oauthReady && !tokenReady) {
    blockers.push("neither MCP OAuth (ACA_MCP_URL) nor scoped CLI token configured");
  }
  return {
    provider: "aca",
    enabled,
    configured,
    ready: enabled && configured,
    authMode: oauthReady ? "mcp_oauth_preferred" : tokenReady ? "cli_token_org_scoped" : "none",
    outboundEnabled: false,
    blockers,
    guidance: [
      "Prefer MCP OAuth: no stored secret, drafts staged for human review",
      "Verify consent-screen scopes; no documented read-only OAuth subset",
      "Outbound activation is never via connector and stays disabled in Trinity",
      "FSL: internal/agency/client use only; never resell as competing hosted product",
    ],
  };
}

export function dataForSeoCommissioningStatus(env: CommissioningEnv): ProviderCommissioningStatus {
  const configured = present(env.DATAFORSEO_LOGIN) && present(env.DATAFORSEO_PASSWORD);
  const dailyCap = env.DATAFORSEO_DAILY_CAP_USD ?? 0;
  const monthlyCap = env.DATAFORSEO_MONTHLY_CAP_USD ?? 0;
  const blockers: string[] = [];
  if (!configured) blockers.push("DATAFORSEO_LOGIN/PASSWORD not configured");
  if (dailyCap <= 0) blockers.push("DATAFORSEO_DAILY_CAP_USD is 0: paid calls blocked");
  if (monthlyCap <= 0) blockers.push("DATAFORSEO_MONTHLY_CAP_USD is 0: paid calls blocked");
  return {
    provider: "dataforseo",
    enabled: configured,
    configured,
    ready: configured && dailyCap > 0 && monthlyCap > 0,
    authMode: configured ? "basic_login_password_no_scoped_keys" : "none",
    outboundEnabled: false,
    blockers,
    guidance: [
      "No scoped keys exist: mitigate with daily caps, IP whitelist, no auto-recharge",
      "Set caps BEFORE the first call; $50 minimum top-up, $1 trial (checked 2026-12-22)",
      "Use sandbox hostname for tests (free, same credentials); Playground bills real money",
      "Unknown cost is never treated as free",
    ],
  };
}

export function gscCommissioningStatus(env: CommissioningEnv): ProviderCommissioningStatus {
  const enabled = env.GSC_ENABLED === true;
  const configured =
    present(env.GSC_PROPERTY) &&
    present(env.GSC_SERVICE_ACCOUNT_EMAIL) &&
    present(env.GSC_SERVICE_ACCOUNT_PRIVATE_KEY);
  const blockers: string[] = [];
  if (!enabled) blockers.push("GSC_ENABLED is false");
  if (!present(env.GSC_PROPERTY)) blockers.push("GSC_PROPERTY not configured");
  if (!present(env.GSC_SERVICE_ACCOUNT_EMAIL)) blockers.push("GSC_SERVICE_ACCOUNT_EMAIL not configured");
  if (!present(env.GSC_SERVICE_ACCOUNT_PRIVATE_KEY)) {
    blockers.push("GSC_SERVICE_ACCOUNT_PRIVATE_KEY not configured (server secret store only)");
  }
  return {
    provider: "gsc",
    enabled,
    configured,
    ready: enabled && configured,
    authMode: configured ? "service_account_webmasters_readonly" : "none",
    outboundEnabled: false,
    blockers,
    guidance: [
      "Scope webmasters.readonly only; grant the service account Restricted access, never Owner",
      "Free; Search Analytics quota 1,200 QPM per site (checked 2026-12-22)",
      "First-party data only — not a substitute for market-wide keyword research",
    ],
  };
}

export function commissioningStatus(env: CommissioningEnv): {
  providers: ProviderCommissioningStatus[];
  anyReady: boolean;
  networkCallsMade: 0;
  honesty: string;
} {
  const providers = [
    acaCommissioningStatus(env),
    dataForSeoCommissioningStatus(env),
    gscCommissioningStatus(env),
  ];
  return {
    providers,
    anyReady: providers.some((p) => p.ready),
    networkCallsMade: 0,
    honesty:
      "Readiness from configuration presence only; zero network calls; secret values never returned; outbound disabled for every provider.",
  };
}

/** Documented DataForSEO unit estimates (USD, checked 2026-12-22). */
export const DATAFORSEO_UNIT_ESTIMATES_USD = {
  serpLiveFirstSerp: 0.004,
  keywordsLiveTask: 0.09,
} as const;

export function estimateDataForSeoCallUsd(kind: keyof typeof DATAFORSEO_UNIT_ESTIMATES_USD, units = 1): number {
  if (!Number.isInteger(units) || units < 1) throw new ValidationError("units must be a positive integer");
  return Math.round(DATAFORSEO_UNIT_ESTIMATES_USD[kind] * units * 1_000_000) / 1_000_000;
}

export interface SpendAuthorization {
  allowed: boolean;
  estimateUsd: number;
  reasons: string[];
}

/**
 * Authorize a paid DataForSEO call against caps. Default caps are 0,
 * so everything is blocked until the owner sets caps. Never auto-raise.
 */
export function authorizeDataForSeoSpend(
  env: CommissioningEnv,
  estimateUsd: number,
  spentTodayUsd: number,
  spentThisMonthUsd: number,
): SpendAuthorization {
  if (!(estimateUsd > 0) || spentTodayUsd < 0 || spentThisMonthUsd < 0) {
    throw new ValidationError("estimate must be > 0 and spend totals >= 0");
  }
  const dailyCap = env.DATAFORSEO_DAILY_CAP_USD ?? 0;
  const monthlyCap = env.DATAFORSEO_MONTHLY_CAP_USD ?? 0;
  const reasons: string[] = [];
  if (!present(env.DATAFORSEO_LOGIN) || !present(env.DATAFORSEO_PASSWORD)) {
    reasons.push("DataForSEO credentials not configured");
  }
  if (dailyCap <= 0) reasons.push("daily cap is 0 (blocked by default)");
  else if (spentTodayUsd + estimateUsd > dailyCap) reasons.push("would exceed daily cap");
  if (monthlyCap <= 0) reasons.push("monthly cap is 0 (blocked by default)");
  else if (spentThisMonthUsd + estimateUsd > monthlyCap) reasons.push("would exceed monthly cap");
  return { allowed: reasons.length === 0, estimateUsd, reasons };
}

/** Throwing variant for call sites that must fail closed. */
export function assertDataForSeoSpendAllowed(
  env: CommissioningEnv,
  estimateUsd: number,
  spentTodayUsd: number,
  spentThisMonthUsd: number,
): void {
  const auth = authorizeDataForSeoSpend(env, estimateUsd, spentTodayUsd, spentThisMonthUsd);
  if (!auth.allowed) {
    throw new BudgetPolicyError(`DataForSEO spend blocked: ${auth.reasons.join("; ")}`, "BUDGET_EXCEEDED");
  }
}

export interface CredentialRotationMeta {
  provider: CommissioningProviderId;
  storedAt: string;
  expiresAt: string | null;
  rotateBy: string;
}

/** Rotation/expiry check from metadata only — never from secret values. */
export function credentialRotationDue(meta: CredentialRotationMeta, nowIso: string): boolean {
  if (Number.isNaN(Date.parse(meta.rotateBy)) || Number.isNaN(Date.parse(nowIso))) {
    throw new ValidationError("rotateBy and now must be ISO dates");
  }
  if (meta.expiresAt !== null && Date.parse(meta.expiresAt) <= Date.parse(nowIso)) return true;
  return Date.parse(meta.rotateBy) <= Date.parse(nowIso);
}

/**
 * Guard: assert a status/serialization payload contains none of the
 * configured secret values. Used by routes/tests so secrets can never
 * be echoed accidentally.
 */
export function assertNoSecretValues(serialized: string, env: CommissioningEnv): void {
  const secrets = [
    env.ACA_API_KEY,
    env.DATAFORSEO_PASSWORD,
    env.GSC_SERVICE_ACCOUNT_PRIVATE_KEY,
  ].filter((s): s is string => present(s) && (s as string).length >= 4);
  for (const secret of secrets) {
    if (serialized.includes(secret)) {
      throw new AppError({ code: "INTERNAL_ERROR", statusCode: 500, message: "Secret value detected in output payload; refusing to emit" });
    }
  }
}

export function venturesCommissioningCounts() {
  return { providers: 3, outboundEnabledProviders: 0, defaultSpendCapUsd: 0 };
}
