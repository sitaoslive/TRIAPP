/**
 * B-017/B-018/B-019 — Truthful integration & env registry.
 *
 * Rules enforced here:
 *  - Status is DERIVED from credential presence only. Presence never means
 *    "live verified": the strongest claim this module can make without a
 *    recorded successful authorized call is `configured_unverified`.
 *  - `live_verified` requires an explicit evidence record (timestamp +
 *    operation) supplied by the caller; it is never inferred.
 *  - Env keys declared in .env.example but not consumed by any adapter are
 *    listed as `declared_not_consumed` instead of implying a connection.
 *  - n8n is zero-runtime: there is no n8n execution path in code. The legacy
 *    N8N_* env keys are recognised only so they can be reported as ignored.
 */
export type IntegrationStatus =
  | "blocked_unconfigured"
  | "configured_unverified"
  | "sandbox_verified"
  | "live_verified"
  | "declared_not_consumed"
  | "zero_runtime_disabled";

export interface IntegrationEvidence {
  verifiedAtIso: string;
  operation: string;
  environment: "sandbox" | "live";
}

export interface IntegrationRegistryEntry {
  id: string;
  provider: string;
  capabilities: readonly string[];
  requiredEnv: readonly string[];
  optionalEnv: readonly string[];
  /** Module that actually consumes the env keys (empty = not consumed). */
  consumedBy: string;
  status: IntegrationStatus;
  missingEnv: readonly string[];
  notes: string;
}

interface RegistryDefinition {
  id: string;
  provider: string;
  capabilities: readonly string[];
  requiredEnv: readonly string[];
  optionalEnv?: readonly string[];
  consumedBy: string;
  notes: string;
  zeroRuntime?: boolean;
}

export const INTEGRATION_DEFINITIONS: readonly RegistryDefinition[] = [
  {
    id: "INT-GHL", provider: "GoHighLevel",
    capabilities: ["contacts.upsert/get/search", "opportunities.create/get/update", "pipelines.list", "workflows.list/enroll(approval)", "social_planner.accounts/schedule(approval)/list", "webhooks.verify+dedupe"],
    requiredEnv: ["GHL_API_KEY", "GHL_LOCATION_ID"],
    optionalEnv: ["GHL_WEBHOOK_PUBLIC_KEY"],
    consumedBy: "apps/api/src/modules/integrations/ghl-adapter.ts",
    notes: "Fail-closed without credentials; social/workflow writes approval-gated.",
  },
  {
    id: "INT-STRIPE", provider: "Stripe",
    capabilities: ["checkout.sessions.create(idempotent)", "checkout.sessions.retrieve", "webhooks.verify"],
    requiredEnv: ["STRIPE_SECRET_KEY"],
    optionalEnv: ["STRIPE_WEBHOOK_SECRET", "STRIPE_CHECKOUT_SUCCESS_URL", "STRIPE_CHECKOUT_CANCEL_URL", "STRIPE_ALLOW_LIVE"],
    consumedBy: "apps/api/src/modules/integrations/stripe-checkout.ts",
    notes: "Test-mode keys cannot charge live; live initiation needs STRIPE_ALLOW_LIVE + owner approval.",
  },
  {
    id: "INT-YOUTUBE", provider: "YouTube Data/Analytics API",
    capabilities: ["videos.insert(resumable, approval)", "videos.update(schedule, approval)", "channels.list", "analytics.query"],
    requiredEnv: ["YOUTUBE_ACCESS_TOKEN"],
    optionalEnv: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN", "YOUTUBE_API_KEY"],
    consumedBy: "apps/api/src/modules/youtube/youtube-api-adapter.ts",
    notes: "OAuth access token required for upload; API key alone is read-only public data and never sufficient to publish.",
  },
  {
    id: "INT-SUPABASE-STORAGE", provider: "Supabase Storage",
    capabilities: ["object.upload", "object.sign", "object.sign_upload", "object.remove"],
    requiredEnv: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"],
    consumedBy: "apps/api/src/modules/integrations/storage-adapter.ts",
    notes: "Signed URLs only from provider; never fabricated locally.",
  },
  {
    id: "INT-CREATIVE-OPENAI", provider: "OpenAI Images",
    capabilities: ["images.generations"],
    requiredEnv: ["OPENAI_API_KEY"],
    consumedBy: "apps/api/src/modules/cinema/providers.ts",
    notes: "Creative pipeline fails closed without key; publish is approval-gated downstream.",
  },
  {
    id: "INT-CREATIVE-LTX", provider: "LTX direct",
    capabilities: ["text-to-video", "image-to-video"],
    requiredEnv: ["LTX_API_KEY"],
    optionalEnv: ["LTX_API_BASE_URL"],
    consumedBy: "apps/api/src/modules/cinema/providers.ts",
    notes: "Direct API only; fal.ai routing is rejected in code.",
  },
  {
    id: "INT-ELEVENLABS", provider: "ElevenLabs",
    capabilities: ["text-to-speech"],
    requiredEnv: ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"],
    consumedBy: "apps/api/src/modules/integrations/external-adapters.ts",
    notes: "Voice synthesis fail-closed without key+voice.",
  },
  {
    id: "INT-APIFY", provider: "Apify",
    capabilities: ["allowlisted actor runs"],
    requiredEnv: ["APIFY_API_TOKEN"],
    consumedBy: "apps/api/src/modules/integrations/external-adapters.ts",
    notes: "Only allowlisted actors; others fail closed before any call.",
  },
  {
    id: "INT-RENDER", provider: "Render Workflows",
    capabilities: ["workflows.runs.dispatch"],
    requiredEnv: ["RENDER_API_KEY", "RENDER_WORKFLOW_SERVICE_ID"],
    optionalEnv: ["RENDER_API_BASE_URL"],
    consumedBy: "apps/api/src/modules/integrations/external-adapters.ts",
    notes: "Primary cloud execution. No n8n failover exists in code (B-019).",
  },
  {
    id: "INT-N8N", provider: "n8n",
    capabilities: [],
    requiredEnv: [],
    optionalEnv: ["N8N_BACKUP_ENABLED", "N8N_BACKUP_WEBHOOK_URL", "N8N_BACKUP_SIGNING_SECRET"],
    consumedBy: "",
    notes: "Zero-runtime enforced in code: legacy N8N_* keys are ignored, never dispatched to.",
    zeroRuntime: true,
  },
];

/** Env keys present in .env.example with no consuming adapter in this codebase. */
export const DECLARED_NOT_CONSUMED_ENV: readonly string[] = [
  "ANTHROPIC_API_KEY", "CLOUDFLARE_API_TOKEN", "DEEPSEEK_API_KEY",
  "FIREBASE_PROJECT_ID", "FIREBASE_SERVICE_ACCOUNT_JSON", "FIRECRAWL_API_KEY",
  "GEMINI_API_KEY", "GHL_WEBHOOK_SECRET", "GITHUB_TOKEN",
  "GOOGLE_WORKSPACE_CLIENT_ID", "GOOGLE_WORKSPACE_CLIENT_SECRET", "GROQ_API_KEY",
  "HERMES_INTERNAL_SECRET", "HERMES_RUNTIME_URL", "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET", "LIVEKIT_URL", "OLLAMA_BASE_URL", "OPENROUTER_API_KEY",
  "PERPLEXITY_API_KEY", "RESEND_API_KEY", "SUPABASE_PUBLISHABLE_KEY",
  "TELEGRAM_OWNER_CHAT_ID", "TRINITY_DAILY_CEILING_CENTS",
  "TRINITY_HERMES_UPSTREAM_ENABLED", "TRINITY_LEASE_SECONDS", "TRINITY_WORKER_ID",
  "VERCEL_TOKEN", "XAI_API_KEY",
];

export function buildIntegrationRegistry(
  env: Readonly<Record<string, string | undefined>>,
  evidence: Readonly<Record<string, IntegrationEvidence>> = {},
): IntegrationRegistryEntry[] {
  return INTEGRATION_DEFINITIONS.map((def) => {
    const missingEnv = def.requiredEnv.filter((k) => !env[k]?.trim());
    let status: IntegrationStatus;
    if (def.zeroRuntime) {
      status = "zero_runtime_disabled";
    } else if (missingEnv.length > 0) {
      status = "blocked_unconfigured";
    } else if (evidence[def.id]?.environment === "live") {
      status = "live_verified";
    } else if (evidence[def.id]?.environment === "sandbox") {
      status = "sandbox_verified";
    } else {
      status = "configured_unverified";
    }
    return {
      id: def.id,
      provider: def.provider,
      capabilities: def.capabilities,
      requiredEnv: def.requiredEnv,
      optionalEnv: def.optionalEnv ?? [],
      consumedBy: def.consumedBy,
      status,
      missingEnv,
      notes: def.notes,
    };
  });
}

/** True when legacy n8n env is set; callers should warn it is ignored. */
export function legacyN8nEnvPresent(env: Readonly<Record<string, string | undefined>>): boolean {
  return ["N8N_BACKUP_ENABLED", "N8N_BACKUP_WEBHOOK_URL", "N8N_BACKUP_SIGNING_SECRET"].some(
    (k) => Boolean(env[k]?.trim()) && env[k]?.trim().toLowerCase() !== "false",
  );
}
