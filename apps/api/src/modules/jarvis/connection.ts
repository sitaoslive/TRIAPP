/**
 * TRI direct connection + self-update + error telemetry contracts.
 * Sandbox logic only. Honest Android limits: no silent install (user
 * install consent / Play signing required), no phone control, no
 * identity acceptance, push/ringing blocked BT-08/BT-21.
 */
export const APP_PACKAGE = "studio.trinityai.tri";
export const RELEASE_CHANNEL = {
  channel: "staging", signing: "debug_signed_not_play_store",
  silentInstall: false, userInstallConsentRequired: true,
  rollback: "keep_previous_apk_reinstall_requires_user_consent",
  updatePrompt: "in_app_banner_exact_version_checksum_changelog",
} as const;

export function heartbeat(input: { appVersion?: string; platform?: string;
  lastMissionId?: string; nowIso?: string } = {}) {
  return {
    package: APP_PACKAGE, appVersion: input.appVersion ?? "0.1.0",
    platform: input.platform ?? "android",
    bridge: { appToApi: "contract_sandbox", apiToClaude: "mission_queue_contract",
      liveClaudeBridge: false, fakePresence: false },
    lastMissionId: input.lastMissionId ?? null,
    serverTimeIso: input.nowIso ?? null,
    pushRinging: { state: "blocked_provider", refs: ["BT-08", "BT-21"] },
    phoneControl: false, identityAcceptance: "owner_only",
    productionGo: false, liveVerifiedPct: 0,
  };
}

export function updateCheck(currentVersionCode: number, latest?: {
  versionCode: number; versionName: string; sha256: string; changelog: string;
}) {
  if (!latest) return { updateAvailable: false, reason: "no_signed_release_published",
    silentInstall: false, userConsentRequired: true };
  if (!/^[a-f0-9]{64}$/.test(latest.sha256))
    return { updateAvailable: false, reason: "release_checksum_missing_fail_closed",
      silentInstall: false, userConsentRequired: true };
  const available = latest.versionCode > currentVersionCode;
  return { updateAvailable: available,
    ...(available ? { latest, prompt: RELEASE_CHANNEL.updatePrompt,
      rollback: RELEASE_CHANNEL.rollback } : {}),
    silentInstall: false, userConsentRequired: true,
    signing: RELEASE_CHANNEL.signing };
}

const FORBIDDEN_TELEMETRY = /password|token|secret|otp|code|cvv|card|iban|ssn|dob|email|phone|address/i;
export function sanitizeTelemetry(event: Record<string, unknown>, consent: boolean) {
  if (!consent) return { accepted: false, reason: "consent_required", stored: false };
  const clean: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [k, v] of Object.entries(event)) {
    if (FORBIDDEN_TELEMETRY.test(k) || typeof v === "object") { dropped.push(k); continue; }
    clean[k] = typeof v === "string" ? v.slice(0, 200) : v;
  }
  return { accepted: true, stored: "sandbox_contract_only", event: clean, dropped,
    privacy: "minimized_no_personal_no_secrets_retention_30d" };
}

export const REMOTE_CONFIG = [
  { key: "paid_execution", enabled: false, failClosed: true },
  { key: "external_comms", enabled: false, failClosed: true },
  { key: "autonomous_missions", enabled: false, failClosed: true },
  { key: "commerce_checkout_live", enabled: false, failClosed: true },
  { key: "push_ringing", enabled: false, failClosed: true, refs: ["BT-08", "BT-21"] },
  { key: "telemetry", enabled: false, failClosed: true, consentRequired: true },
] as const;
export function remoteConfig(overrides: Record<string, boolean> = {}) {
  // Unknown keys ignored; known risky keys cannot be enabled by config alone.
  return REMOTE_CONFIG.map((f) => ({ ...f,
    enabled: f.key in overrides ? false : f.enabled,
    ...(f.key in overrides ? { overrideRejected: "requires_exact_owner_approval_and_readback" } : {}) }));
}

export function healthDashboard(checks: Record<string, boolean> = {}) {
  const items = [
    { id: "api_health_live", ok: checks.api ?? false },
    { id: "staging_db_login", ok: checks.db ?? false, blocker: "supabase_staging_unconfigured" },
    { id: "claude_bridge_live", ok: false, blocker: "mission_queue_contract_only" },
    { id: "push_ringing", ok: false, blocker: "BT-08_BT-21" },
    { id: "samsung_acceptance", ok: checks.samsung ?? false, blocker: "owner_physical_device" },
  ];
  return { items, healthy: items.every((i) => i.ok),
    readbackRequired: true, productionGo: false, liveVerifiedPct: 0,
    verifiedRevenueUsd: 0 };
}

const SAFE_FIXES = new Set(["restart_staging_service", "clear_cache", "retry_health_check",
  "rotate_logs", "rebuild_apk", "regenerate_contracts"]);
export function autoFixGate(action: string) {
  return SAFE_FIXES.has(action)
    ? { action, mode: "automatic_safe", evidence: ["before_state", "action", "after_readback"] }
    : { action, mode: "exact_owner_approval_required",
        reason: "risky_or_irreversible_or_spend_publish_send_delete_deploy" };
}
