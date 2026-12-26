import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { ValidationError } from "../errors/app-error.js";
import { isSafeOutboundUrl } from "../modules/security/outbound-url.js";

const BooleanEnvSchema = z
  .union([z.boolean(), z.string()])
  .transform((value, ctx) => {
    if (typeof value === "boolean") {
      return value;
    }
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0") {
      return false;
    }
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Expected boolean ("true" | "false"), received "${value}"`,
    });
    return z.NEVER;
  });

const OptionalNonEmptyStringSchema = z
  .string()
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined;
    const trimmed = v.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  });

/**
 * C-018 SSRF guard for provider base URLs — single implementation in
 * modules/security/outbound-url.ts (https, public host, no credentials).
 */
export function isSafeProviderUrl(raw: string): boolean {
  return isSafeOutboundUrl(raw);
}

const SafeProviderUrlSchema = OptionalNonEmptyStringSchema.refine(
  (v) => v === undefined || isSafeProviderUrl(v),
  { message: "Provider base URL must be https with a public host (SSRF guard)" },
);

const EnvObjectSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
    APP_VERSION: z.string().trim().min(1).default("0.1.0"),
    HOST: z.string().trim().min(1).default("127.0.0.1"),
    PORT: z.coerce.number().int().min(0).max(65535).default(3001),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    DATABASE_URL: OptionalNonEmptyStringSchema,
    DATABASE_SCHEMA: z
      .string()
      .trim()
      .regex(/^[a-z_][a-z0-9_]*$/, "DATABASE_SCHEMA must be a valid lowercase SQL identifier")
      .default("triapp"),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(5000),
    DATABASE_HEALTH_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(2000),
    // DB TLS: explicit mode wins over DATABASE_URL sslmode. Unset = URL-driven
    // behavior (no silent weakening). Production rejects disable/no-verify.
    DB_SSL_MODE: z
      .string()
      .optional()
      .transform((v) => {
        if (v === undefined) return undefined;
        const trimmed = v.trim().toLowerCase();
        return trimmed.length > 0 ? trimmed : undefined;
      })
      .pipe(z.enum(["disable", "no-verify", "verify-ca", "verify-full"]).optional()),
    DB_SSL_CA: OptionalNonEmptyStringSchema,
    SUPABASE_URL: SafeProviderUrlSchema,
    SUPABASE_ANON_KEY: OptionalNonEmptyStringSchema,
    CREATIVE_STUDIO_STORE_PATH: OptionalNonEmptyStringSchema,
    TRINITY_PREPAID_ONLY: BooleanEnvSchema.default(true),
    TRINITY_MAX_DAILY_BUDGET_CENTS: z.coerce.number().int().min(1).max(500).default(500),
    TRINITY_AUTH_TOKEN_SECRET: OptionalNonEmptyStringSchema,
    INTERNAL_WORKER_SECRET: OptionalNonEmptyStringSchema,
    INTERNAL_WORKER_URL: SafeProviderUrlSchema,
    OMNIROUTE_VERIFIED_MODELS_JSON: OptionalNonEmptyStringSchema,
    NEOKENS_VERIFIED_MODELS_JSON: OptionalNonEmptyStringSchema,
    NEOKENS_MODEL_POLICY_JSON: OptionalNonEmptyStringSchema,
    NEOKENS_VERIFIED_BALANCE_CENTS: z.coerce.number().int().min(0).optional(),
    NEOKENS_BALANCE_VERIFIED_AT: OptionalNonEmptyStringSchema,
    HERMES_WEBHOOK_URL: SafeProviderUrlSchema,
    OUTBOX_SINK_URL: SafeProviderUrlSchema,
    // D-008: optional owner alert webhook (https). Unset = alerts logged only.
    ALERT_WEBHOOK_URL: SafeProviderUrlSchema,
    STRIPE_CHECKOUT_SUCCESS_URL: OptionalNonEmptyStringSchema,
    STRIPE_CHECKOUT_CANCEL_URL: OptionalNonEmptyStringSchema,
    STRIPE_ALLOW_LIVE: BooleanEnvSchema.default(false),
    YOUTUBE_ACCESS_TOKEN: OptionalNonEmptyStringSchema,
    YOUTUBE_CLIENT_ID: OptionalNonEmptyStringSchema,
    YOUTUBE_CLIENT_SECRET: OptionalNonEmptyStringSchema,
    YOUTUBE_REFRESH_TOKEN: OptionalNonEmptyStringSchema,
    YOUTUBE_API_KEY: OptionalNonEmptyStringSchema,
    ETSY_API_KEY: OptionalNonEmptyStringSchema,
    GUMROAD_ACCESS_TOKEN: OptionalNonEmptyStringSchema,
    PAYHIP_API_KEY: OptionalNonEmptyStringSchema,
    SHOPIFY_STORE_DOMAIN: OptionalNonEmptyStringSchema,
    SHOPIFY_ACCESS_TOKEN: OptionalNonEmptyStringSchema,
    PRINTFUL_API_KEY: OptionalNonEmptyStringSchema,
    PRINTIFY_API_TOKEN: OptionalNonEmptyStringSchema,
    ALPACA_PAPER_API_KEY: OptionalNonEmptyStringSchema,
    ALPACA_PAPER_API_SECRET: OptionalNonEmptyStringSchema,
    ALPACA_LIVE_API_KEY: OptionalNonEmptyStringSchema,
    ALPACA_LIVE_API_SECRET: OptionalNonEmptyStringSchema,
    MARKET_DATA_API_KEY: OptionalNonEmptyStringSchema,
    QUANT_LIVE_TRADING_AUTHORIZED: BooleanEnvSchema.default(false),
    QWEN4_ENABLED: BooleanEnvSchema.default(false),
    QWEN4_MODEL_ID: z.string().trim().min(1).default("Qwen/Qwen4-35B-A3B"),
    QWEN4_REVISION: OptionalNonEmptyStringSchema,
    QWEN4_ENDPOINT_URL: SafeProviderUrlSchema,
    QWEN4_FREE_ONLY: BooleanEnvSchema.default(true),
    QWEN4_MAX_CONTEXT_TOKENS: z.coerce.number().int().min(1024).max(1048576).default(262144),
    QWEN4_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(131072).default(8192),
    QWEN4_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600000).default(120000),
    AI_FREE_FIRST: BooleanEnvSchema.default(true),
    AI_PAID_FALLBACK_ENABLED: BooleanEnvSchema.default(false),
    AI_DAILY_BUDGET_USD: z.coerce.number().min(0).max(5).default(0),
    HF_TOKEN: OptionalNonEmptyStringSchema,
    SAPPER_CONCEPTS_ENABLED: BooleanEnvSchema.default(false),
    SELLBIRD_OUTBOUND_ENABLED: BooleanEnvSchema.default(false),
    MARKETING_SKILLS_ENABLED: BooleanEnvSchema.default(false),
    EXTERNAL_PUBLICATION_ENABLED: BooleanEnvSchema.default(false),
    TRINITY_OUTBOUND_ENABLED: BooleanEnvSchema.default(false),
    SECURITY_DYNAMIC_TESTING_ENABLED: BooleanEnvSchema.default(false),
    AGENT_AUTOMATION_MODE: z.enum(["research", "preparation", "supervised", "controlled"]).default("supervised"),
    AGENT_DAILY_SPEND_BUDGET_USD: z.coerce.number().min(0).max(5).default(0),
    GROWTH_DAILY_BUDGET_USD: z.coerce.number().min(0).max(5).default(0),
    REVERSEBUSINESS_ENABLED: BooleanEnvSchema.default(false),
    REVERSEBUSINESS_UPSTREAM_REVISION: OptionalNonEmptyStringSchema,
    REVERSEBUSINESS_MAX_PAGES: z.coerce.number().int().min(1).max(5).default(5),
    REVERSEBUSINESS_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(600).default(60),
    ALTORANK_ENABLED: BooleanEnvSchema.default(false),
    ALTORANK_UPSTREAM_REVISION: OptionalNonEmptyStringSchema,
    ALTORANK_BASE_URL: SafeProviderUrlSchema,
    ALTORANK_API_KEY: OptionalNonEmptyStringSchema,
    ALTORANK_PUBLISHING_ENABLED: BooleanEnvSchema.default(false),
    ACA_ENABLED: BooleanEnvSchema.default(false),
    ACA_BASE_URL: SafeProviderUrlSchema,
    ACA_API_KEY: OptionalNonEmptyStringSchema,
    ACA_MCP_URL: SafeProviderUrlSchema,
    ACA_WORKSPACE_ID: OptionalNonEmptyStringSchema,
    ACA_OUTBOUND_ENABLED: BooleanEnvSchema.default(false),
    DATAFORSEO_LOGIN: OptionalNonEmptyStringSchema,
    DATAFORSEO_PASSWORD: OptionalNonEmptyStringSchema,
    SELLBIRD_API_TOKEN: OptionalNonEmptyStringSchema,
    DATAFORSEO_DAILY_CAP_USD: z.coerce.number().min(0).max(5).default(0),
    DATAFORSEO_MONTHLY_CAP_USD: z.coerce.number().min(0).max(50).default(0),
    GSC_ENABLED: BooleanEnvSchema.default(false),
    GSC_PROPERTY: OptionalNonEmptyStringSchema,
    GSC_SERVICE_ACCOUNT_EMAIL: OptionalNonEmptyStringSchema,
    GSC_SERVICE_ACCOUNT_PRIVATE_KEY: OptionalNonEmptyStringSchema,
    VENTURE_DAILY_BUDGET_USD: z.coerce.number().min(0).max(5).default(0),
    EXTERNAL_COMMUNICATION_ENABLED: BooleanEnvSchema.default(false),
    SUPABASE_SERVICE_ROLE_KEY: OptionalNonEmptyStringSchema,
    TRINITY_AUTH_ISSUER: z.string().trim().min(1).default("trinity-rebirth"),
    TRINITY_AUTH_AUDIENCE: z.string().trim().min(1).default("trinity-api"),
    // A-007/C-023: comma-separated CORS origin allowlist (exact origins).
    TRINITY_CORS_ALLOWED_ORIGINS: OptionalNonEmptyStringSchema,
    // C-007: server-side webhook secrets JSON {"provider":"secret"}.
    TRINITY_WEBHOOK_SECRETS_JSON: OptionalNonEmptyStringSchema,
    // C-018: extra provider host allowlist suffixes (comma-separated).
    TRINITY_PROVIDER_HOST_ALLOWLIST: OptionalNonEmptyStringSchema,
    // C-023: trust X-Forwarded-For only behind a known proxy (exact hop count).
    TRINITY_LEX_WORKSPACE_IDS: OptionalNonEmptyStringSchema,
    TRINITY_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    // C-001: platform/global admins, separate from workspace owners.
    TRINITY_PLATFORM_ADMIN_USER_IDS: OptionalNonEmptyStringSchema,
    // A-003/C-010: owner login (scrypt hash; never a plaintext password).
    TRINITY_OWNER_EMAIL: OptionalNonEmptyStringSchema,
    TRINITY_OWNER_USER_ID: OptionalNonEmptyStringSchema,
    TRINITY_OWNER_PASSWORD_HASH: OptionalNonEmptyStringSchema,
    // Jarvis web push (VAPID): unset = subscription honestly blocked,
    // sender uncommissioned. Public key is served to the owner PWA only;
    // private key never leaves the server.
    TRINITY_VAPID_PUBLIC_KEY: OptionalNonEmptyStringSchema,
    TRINITY_VAPID_PRIVATE_KEY: OptionalNonEmptyStringSchema,
    TRINITY_VAPID_SUBJECT: OptionalNonEmptyStringSchema,
    // C-008: paid reservations above this need an approved approval request.
    TRINITY_APPROVAL_REQUIRED_ABOVE_CENTS: z.coerce.number().int().min(0).max(500).optional(),
    // A-011: explicit seed owner identity (never "first auth user").
    TRINITY_SEED_OWNER_EMAIL: OptionalNonEmptyStringSchema,
    TRINITY_SEED_OWNER_USER_ID: OptionalNonEmptyStringSchema,
    OMNIROUTE_BASE_URL: SafeProviderUrlSchema,
    OMNIROUTE_API_KEY: OptionalNonEmptyStringSchema,
    NEOKENS_BASE_URL: SafeProviderUrlSchema,
    NEOKENS_API_KEY: OptionalNonEmptyStringSchema,
    NEOKENS_PROTOCOL: z.enum(["anthropic", "openai_compatible"]).default("anthropic"),
    OPENAI_API_KEY: OptionalNonEmptyStringSchema,
    OPENAI_BASE_URL: SafeProviderUrlSchema,
    OPENAI_VERIFIED_MODELS_JSON: OptionalNonEmptyStringSchema,
    ANTHROPIC_API_KEY: OptionalNonEmptyStringSchema,
    ANTHROPIC_BASE_URL: SafeProviderUrlSchema,
    ANTHROPIC_VERIFIED_MODELS_JSON: OptionalNonEmptyStringSchema,
    HERMES_EMAIL_WEBHOOK_URL: SafeProviderUrlSchema,
    HERMES_SMS_WEBHOOK_URL: SafeProviderUrlSchema,
    HERMES_PUSH_WEBHOOK_URL: SafeProviderUrlSchema,
    LTX_API_KEY: OptionalNonEmptyStringSchema,
    LTX_API_BASE_URL: SafeProviderUrlSchema,
    PROVIDER_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    GHL_API_KEY: OptionalNonEmptyStringSchema,
    GHL_LOCATION_ID: OptionalNonEmptyStringSchema,
    GHL_WEBHOOK_PUBLIC_KEY: OptionalNonEmptyStringSchema,
    GHL_WEBHOOK_SECRET: OptionalNonEmptyStringSchema,
    STRIPE_SECRET_KEY: OptionalNonEmptyStringSchema,
    STRIPE_WEBHOOK_SECRET: OptionalNonEmptyStringSchema,
    TELEGRAM_BOT_TOKEN: OptionalNonEmptyStringSchema,
    TELEGRAM_ACADEMY_CHANNEL_ID: OptionalNonEmptyStringSchema,
    ELEVENLABS_API_KEY: OptionalNonEmptyStringSchema,
    ELEVENLABS_VOICE_ID: OptionalNonEmptyStringSchema,
    APIFY_API_TOKEN: OptionalNonEmptyStringSchema,
    RENDER_API_BASE_URL: SafeProviderUrlSchema,
    RENDER_API_KEY: OptionalNonEmptyStringSchema,
    RENDER_WORKFLOW_SERVICE_ID: OptionalNonEmptyStringSchema,
    // Strictly opt-in emergency failover backup to Render (disabled by default; Render is always primary)
    N8N_BACKUP_ENABLED: BooleanEnvSchema.default(false),
    N8N_BACKUP_WEBHOOK_URL: SafeProviderUrlSchema,
    N8N_BACKUP_SIGNING_SECRET: OptionalNonEmptyStringSchema,
  });
export const EnvShapeKeys = Object.keys(EnvObjectSchema.shape);
export const EnvSchema = EnvObjectSchema.superRefine((env, ctx) => {
    if (env.DATABASE_URL !== undefined) {
      const lower = env.DATABASE_URL.toLowerCase();
      if (!lower.startsWith("postgres://") && !lower.startsWith("postgresql://")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATABASE_URL"],
          message: "DATABASE_URL must use postgres:// or postgresql:// scheme",
        });
      }
    }

    if (env.NODE_ENV === "production" && (env.DB_SSL_MODE === "disable" || env.DB_SSL_MODE === "no-verify")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DB_SSL_MODE"],
        message: "DB_SSL_MODE disable/no-verify is forbidden in production; use verify-ca or verify-full with DB_SSL_CA",
      });
    }
    if (env.TRINITY_CORS_ALLOWED_ORIGINS?.split(",").some((o) => o.trim() === "*")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["TRINITY_CORS_ALLOWED_ORIGINS"],
        message: "Wildcard CORS origin is forbidden; list exact origins",
      });
    }
    if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") {
      if (!env.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATABASE_URL"],
          message: `DATABASE_URL is required in ${env.NODE_ENV}`,
        });
      }
      if (!env.TRINITY_AUTH_TOKEN_SECRET || env.TRINITY_AUTH_TOKEN_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["TRINITY_AUTH_TOKEN_SECRET"],
          message: `TRINITY_AUTH_TOKEN_SECRET (min 32 chars) is required in ${env.NODE_ENV}`,
        });
      }
    }
  });

export type AppConfig = z.infer<typeof EnvSchema>;

export function parseDotEnvContent(raw: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!/^[A-Z0-9_]+$/.test(key)) continue;
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

/**
 * Loads local `.env` into targetEnv in development ONLY (never in production/staging/test),
 * without ever overwriting explicitly provided environment variables.
 */
export function loadLocalDotEnv(
  targetEnv: Record<string, string | undefined> = process.env,
  searchDirs: readonly string[] = [process.cwd(), resolve(process.cwd(), "..", "..")],
): { loadedFile: string | null; keysApplied: number } {
  const nodeEnv = (targetEnv.NODE_ENV ?? "development").trim().toLowerCase();
  if (nodeEnv === "production" || nodeEnv === "staging" || nodeEnv === "test") {
    return { loadedFile: null, keysApplied: 0 };
  }
  if ((targetEnv.TRIAPP_SKIP_DOTENV ?? "").trim() === "1") {
    return { loadedFile: null, keysApplied: 0 };
  }
  for (const dir of searchDirs) {
    const candidate = resolve(dir, ".env");
    if (!existsSync(candidate)) continue;
    const entries = parseDotEnvContent(readFileSync(candidate, "utf8"));
    let keysApplied = 0;
    for (const [key, value] of Object.entries(entries)) {
      if (targetEnv[key] === undefined || targetEnv[key]?.trim() === "") {
        if (value.trim().length > 0) {
          targetEnv[key] = value;
          keysApplied += 1;
        }
      }
    }
    return { loadedFile: candidate, keysApplied };
  }
  return { loadedFile: null, keysApplied: 0 };
}

export function loadConfig(rawEnv: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "_root";
      const existing = fieldErrors[key] ?? [];
      existing.push(issue.message);
      fieldErrors[key] = existing;
    }
    throw new ValidationError("Invalid environment configuration", {
      fields: fieldErrors,
    });
  }
  return parsed.data;
}

/** Deployed-commit identity for exact-SHA certification. Honest "unknown"
 * when unresolvable; garbage values are dropped, never echoed. */
export function resolveBuildCommitSha(
  env: Record<string, string | undefined> = process.env,
): string {
  for (const key of ["TRIAPP_BUILD_SHA", "RENDER_GIT_COMMIT", "GITHUB_SHA"]) {
    const v = env[key]?.trim().toLowerCase();
    if (v && /^[0-9a-f]{7,40}$/.test(v)) return v;
  }
  return "unknown";
}
