import { createHmac, timingSafeEqual } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import { assertNonEmpty, cloneRecord } from "../revenue-engine/types.js";

/**
 * Growth partition G5 (§§17-25) — outreach compliance + email infrastructure.
 *
 * Fail-closed, deterministic, no network. This module never sends anything:
 * it only decides whether a proposed send is allowed, describes email
 * infrastructure honestly (missing pieces => `not_configured` with
 * actionable setup steps, never a fabricated "ready"), and verifies signed
 * inbound webhooks. Anti-abuse invariants are hard validators, not policy
 * prose: domain/account rotation, spam evasion, fake identities, mass
 * unsolicited messaging, purchased/scraped lists and unauthorized scraping
 * or private-data harvesting are rejected wherever they appear in config.
 */

export type Jurisdiction = "US" | "EU_EEA" | "UK" | "CA" | "OTHER";
export type ComplianceRegime = "CAN_SPAM" | "GDPR_EPRIVACY" | "UK_GDPR_PECR" | "CASL" | "STRICTEST_DEFAULT";
export type OutreachChannel = "email" | "sms" | "whatsapp" | "voice" | "social_dm";
export type ConsentBasis =
  | "explicit_opt_in"
  | "soft_opt_in_existing_customer"
  | "existing_business_relationship"
  | "legitimate_interest_b2b"
  | "transactional"
  | "none";

export function regimeForJurisdiction(jurisdiction: Jurisdiction): ComplianceRegime {
  switch (jurisdiction) {
    case "US": return "CAN_SPAM";
    case "EU_EEA": return "GDPR_EPRIVACY";
    case "UK": return "UK_GDPR_PECR";
    case "CA": return "CASL";
    case "OTHER": return "STRICTEST_DEFAULT";
  }
}

/** Normalize a recipient identifier for suppression/dedupe matching. */
export function normalizeContactKey(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replace(/[^\d+]/g, "");
  return digits || trimmed;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isEmailAddress(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

// ---------------------------------------------------------------------------
// Anti-abuse validators
// ---------------------------------------------------------------------------

const FORBIDDEN_CONFIG_KEYS: Readonly<Record<string, string>> = {
  domainrotation: "domain rotation is spam evasion and is prohibited",
  rotatedomains: "domain rotation is spam evasion and is prohibited",
  accountrotation: "account rotation is spam evasion and is prohibited",
  rotateaccounts: "account rotation is spam evasion and is prohibited",
  senderrotation: "sender rotation is spam evasion and is prohibited",
  rotatesenders: "sender rotation is spam evasion and is prohibited",
  ipwarmuprotation: "IP/domain rotation for evasion is prohibited",
  spamevasion: "spam-filter evasion is prohibited",
  evadefilters: "spam-filter evasion is prohibited",
  bypasssuppression: "bypassing the suppression list is prohibited",
  ignoresuppression: "ignoring the suppression list is prohibited",
  ignoreoptout: "ignoring opt-outs is prohibited",
  fakeidentity: "fake sender identities are prohibited",
  fakeidentities: "fake sender identities are prohibited",
  spoofsender: "spoofing a sender is prohibited",
  spoofing: "spoofing a sender is prohibited",
  massunsolicited: "mass unsolicited messaging is prohibited",
  purchasedlist: "purchased/rented contact lists are prohibited",
  rentedlist: "purchased/rented contact lists are prohibited",
  scrapedlist: "scraped contact lists are prohibited",
  harvestedcontacts: "harvested contacts are prohibited",
  unauthorizedscraping: "unauthorized scraping is prohibited",
  privatedataharvesting: "private-data harvesting is prohibited",
  harvestprivatedata: "private-data harvesting is prohibited",
  snowshoespam: "snowshoe spam is prohibited",
  consumeraccountpool: "pooling consumer accounts to send at scale is prohibited",
};

function scanForForbidden(value: unknown, path: string, found: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanForForbidden(item, `${path}[${i}]`, found));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      const reason = FORBIDDEN_CONFIG_KEYS[normalized];
      // A key that is present and not explicitly disabled (false/0/"") is a
      // request for the prohibited behaviour.
      if (reason && child !== false && child !== 0 && child !== "" && child !== null && child !== undefined) {
        found.push(`${path}.${key}: ${reason}`);
      }
      scanForForbidden(child, `${path}.${key}`, found);
    }
  }
}

/** Reject any config that asks for rotation/evasion/fake-identity behaviour. */
export function assertNoAbuseConfig(config: unknown, label = "config"): void {
  const found: string[] = [];
  scanForForbidden(config, label, found);
  if (found.length > 0) {
    throw new ValidationError(`Prohibited outreach configuration rejected: ${found.join("; ")}`);
  }
}

const FORBIDDEN_ACQUISITION = new Set([
  "purchased_list", "rented_list", "scraped", "scraping", "harvested",
  "private_data_harvesting", "unauthorized_scraping", "brokered_list",
  "leaked_data", "breach_data",
]);

export function assertLegitimateAcquisitionMethod(method: string): string {
  const normalized = method.trim().toLowerCase();
  if (FORBIDDEN_ACQUISITION.has(normalized)) {
    throw new ValidationError(
      `Acquisition method '${method}' is prohibited: only authorized/first-party leads are accepted`,
    );
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Suppression list — opt-outs honored across channels, immediately
// ---------------------------------------------------------------------------

export type SuppressionReason =
  | "unsubscribe" | "opt_out" | "complaint" | "hard_bounce" | "legal" | "manual";

export interface SuppressionEntry {
  businessId: string;
  contactKey: string;
  channel: OutreachChannel | "all";
  reason: SuppressionReason;
  source: string;
  recordedAt: string;
}

export class SuppressionList {
  private readonly entries: SuppressionEntry[] = [];

  public add(input: Omit<SuppressionEntry, "contactKey"> & { contactKey: string }): SuppressionEntry {
    assertNonEmpty(input.businessId, "businessId");
    assertNonEmpty(input.source, "source");
    const entry: SuppressionEntry = {
      ...input,
      contactKey: normalizeContactKey(assertNonEmpty(input.contactKey, "contactKey")),
    };
    const dupe = this.entries.some(
      (e) => e.businessId === entry.businessId && e.contactKey === entry.contactKey
        && e.channel === entry.channel && e.reason === entry.reason,
    );
    if (!dupe) this.entries.push(entry);
    return cloneRecord(entry);
  }

  /**
   * Unsubscribe/opt-out/complaint/legal suppressions apply across ALL
   * channels for the business, whatever channel they arrived on. A hard
   * bounce suppresses only the channel that bounced.
   */
  public find(businessId: string, contactKey: string, channel: OutreachChannel): SuppressionEntry | undefined {
    const key = normalizeContactKey(contactKey);
    return this.entries.find((e) => {
      if (e.businessId !== businessId || e.contactKey !== key) return false;
      if (e.reason === "hard_bounce") return e.channel === channel || e.channel === "all";
      return true; // cross-channel honor
    });
  }

  public isSuppressed(businessId: string, contactKey: string, channel: OutreachChannel): boolean {
    return this.find(businessId, contactKey, channel) !== undefined;
  }

  public list(businessId?: string): SuppressionEntry[] {
    return cloneRecord(businessId ? this.entries.filter((e) => e.businessId === businessId) : this.entries);
  }
}

// ---------------------------------------------------------------------------
// Outreach compliance engine
// ---------------------------------------------------------------------------

export interface SenderIdentity {
  legalName: string;
  fromName: string;
  fromAddress: string;
  replyTo?: string;
  physicalAddress?: string;
  /** Attested/verified that the sender identity is real and owned by the business. */
  identityVerified: boolean;
}

export interface SoftOptInConditions {
  existingCustomer: boolean;
  similarProductsOrServices: boolean;
  optOutOfferedAtCollection: boolean;
  optOutInEveryMessage: boolean;
}

export interface OutreachComplianceInput {
  businessId: string;
  jurisdiction: Jurisdiction;
  channel: OutreachChannel;
  recipientKey: string;
  consentBasis: ConsentBasis;
  consentEvidenceRef?: string;
  legitimateInterestAssessmentRef?: string;
  privacyNoticeRef?: string;
  softOptIn?: SoftOptInConditions;
  isCommercial: boolean;
  sender: SenderIdentity;
  subject?: string;
  body?: string;
  isReply?: boolean;
  hasUnsubscribeMechanism: boolean;
  suppressionList: SuppressionList;
  /** Any extra provider/campaign config — scanned for abuse patterns. */
  campaignConfig?: Record<string, unknown>;
}

export interface ComplianceCheck {
  id: string;
  passed: boolean;
  detail: string;
}

export interface ComplianceDecision {
  allowed: boolean;
  regime: ComplianceRegime;
  jurisdiction: Jurisdiction;
  channel: OutreachChannel;
  checks: ComplianceCheck[];
  failures: string[];
}

const DECEPTIVE_SUBJECT_PATTERNS: readonly RegExp[] = [
  /^(re|fwd?):/i, // fake thread prefix when not a reply (checked with isReply)
  /\b(free money|guaranteed income|act now or lose|you have won|claim your prize)\b/i,
  /\b(urgent action required|account suspended|verify your password)\b/i,
];

export function evaluateOutreachCompliance(input: OutreachComplianceInput): ComplianceDecision {
  // Abuse config is a hard rejection, not a soft check failure.
  if (input.campaignConfig) assertNoAbuseConfig(input.campaignConfig, "campaignConfig");

  const regime = regimeForJurisdiction(input.jurisdiction);
  const checks: ComplianceCheck[] = [];
  const check = (id: string, passed: boolean, detail: string): void => {
    checks.push({ id, passed, detail });
  };

  // Suppression first: an opted-out recipient blocks everything.
  const suppressed = input.suppressionList.find(input.businessId, input.recipientKey, input.channel);
  check("suppression", !suppressed,
    suppressed
      ? `recipient is suppressed (${suppressed.reason} via ${suppressed.channel}, source ${suppressed.source}); opt-outs are honored across channels`
      : "recipient is not on the suppression list");

  // Consent basis per regime. Trinity policy is stricter than CAN-SPAM's
  // floor: no commercial outreach without an authorized basis, anywhere.
  const basis = input.consentBasis;
  if (!input.isCommercial || basis === "transactional") {
    check("consent_basis", basis === "transactional" || !input.isCommercial,
      "transactional/non-commercial message");
  } else if (basis === "none") {
    check("consent_basis", false,
      `${regime}: no consent basis — mass unsolicited messaging is prohibited; an authorized/first-party basis is required`);
  } else if (basis === "explicit_opt_in") {
    check("consent_basis", Boolean(input.consentEvidenceRef?.trim()),
      input.consentEvidenceRef
        ? "explicit opt-in with evidence reference"
        : `${regime}: explicit opt-in claimed without a consent evidence reference`);
  } else if (basis === "soft_opt_in_existing_customer") {
    const s = input.softOptIn;
    const ok = Boolean(s?.existingCustomer && s.similarProductsOrServices
      && s.optOutOfferedAtCollection && s.optOutInEveryMessage);
    check("consent_basis", ok,
      ok
        ? "soft opt-in: existing customer, similar products, opt-out at collection and in every message"
        : `${regime}: soft opt-in requires existing customer + similar products + opt-out offered at collection and in every message`);
  } else if (basis === "existing_business_relationship") {
    // CASL implied consent / CAN-SPAM relationship; not a basis under
    // GDPR/ePrivacy or PECR marketing rules without soft-opt-in conditions.
    const ok = regime === "CASL" || regime === "CAN_SPAM";
    check("consent_basis", ok && Boolean(input.consentEvidenceRef?.trim()),
      ok
        ? (input.consentEvidenceRef
          ? "existing business relationship with evidence reference"
          : `${regime}: existing business relationship claimed without an evidence reference`)
        : `${regime}: an existing relationship alone is not a marketing basis here; use explicit or soft opt-in`);
  } else {
    // legitimate_interest_b2b
    const ok = regime === "CAN_SPAM" && Boolean(input.legitimateInterestAssessmentRef?.trim());
    check("consent_basis", ok,
      ok
        ? "B2B legitimate interest with documented assessment (US only in this policy)"
        : `${regime}: legitimate interest is not accepted as a marketing basis in this policy for this jurisdiction, or no assessment reference was supplied`);
  }

  if ((regime === "GDPR_EPRIVACY" || regime === "UK_GDPR_PECR" || regime === "STRICTEST_DEFAULT") && input.isCommercial) {
    check("privacy_notice", Boolean(input.privacyNoticeRef?.trim()),
      input.privacyNoticeRef
        ? "privacy notice reference supplied"
        : `${regime}: a privacy notice reference is required for commercial outreach`);
  }

  // Sender truthfulness.
  const sender = input.sender;
  check("sender_identity", Boolean(sender.legalName.trim() && sender.fromName.trim() && sender.identityVerified),
    sender.identityVerified
      ? "sender legal name present and identity verified"
      : "sender identity is not verified — fake or unverified sender identities are prohibited");
  check("sender_address", isEmailAddress(sender.fromAddress),
    isEmailAddress(sender.fromAddress) ? "from address is a valid mailbox" : "from address is not a valid email address");
  if (sender.replyTo !== undefined) {
    check("reply_to", isEmailAddress(sender.replyTo), "reply-to must be a valid, monitored mailbox");
  }

  // Physical postal address: required for commercial email under CAN-SPAM
  // and CASL; required sender identification under GDPR/ePrivacy & PECR.
  // Trinity requires it for all commercial email.
  if (input.isCommercial && input.channel === "email") {
    check("physical_address", Boolean(sender.physicalAddress?.trim()),
      sender.physicalAddress
        ? "physical postal address supplied"
        : `${regime}: a valid physical postal address is required in commercial email`);
    if (regime === "CASL") {
      check("casl_contact_info", Boolean(sender.replyTo?.trim() || sender.physicalAddress?.trim()),
        "CASL requires sender identification plus a contact method valid for at least 60 days");
    }
  }

  // Unsubscribe / opt-out mechanism.
  if (input.isCommercial) {
    check("unsubscribe_mechanism", input.hasUnsubscribeMechanism,
      input.hasUnsubscribeMechanism
        ? "working unsubscribe/opt-out mechanism declared"
        : `${regime}: commercial messages must carry a working unsubscribe/opt-out mechanism`);
    if (input.body !== undefined) {
      const mentions = /\b(unsubscribe|opt[\s-]?out|stop|baja|cancelar suscripci)/i.test(input.body);
      check("unsubscribe_in_body", mentions,
        mentions ? "opt-out wording present in body" : "message body does not mention how to unsubscribe/opt out");
    }
  }

  // Subject truthfulness.
  if (input.channel === "email") {
    const subject = input.subject?.trim() ?? "";
    let subjectOk = subject.length > 0;
    let detail = subjectOk ? "subject present" : "commercial email requires a non-empty, truthful subject";
    if (subjectOk) {
      for (const pattern of DECEPTIVE_SUBJECT_PATTERNS) {
        if (pattern.test(subject) && !(input.isReply && /^(re|fwd?):/i.test(subject))) {
          subjectOk = false;
          detail = `subject matches a deceptive pattern (${pattern.source}); deceptive subject lines are prohibited`;
          break;
        }
      }
    }
    check("subject_truth", subjectOk, detail);
  }

  const failures = checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.detail}`);
  return {
    allowed: failures.length === 0,
    regime,
    jurisdiction: input.jurisdiction,
    channel: input.channel,
    checks,
    failures,
  };
}

export function assertOutreachAllowed(input: OutreachComplianceInput): ComplianceDecision {
  const decision = evaluateOutreachCompliance(input);
  if (!decision.allowed) {
    throw new ValidationError(`Outreach blocked by compliance (${decision.regime}): ${decision.failures.join("; ")}`);
  }
  return decision;
}

// ---------------------------------------------------------------------------
// Email infrastructure descriptors (honest not_configured, scoped creds)
// ---------------------------------------------------------------------------

export type AuthCheckStatus = "pass" | "fail" | "not_checked";

export interface DnsAuthCheck {
  status: AuthCheckStatus;
  checkedAt?: string;
  evidenceRef?: string;
}

export interface EmailInfrastructureInput {
  businessId: string;
  provider: string;
  sendingDomain?: string;
  /** Reference only, e.g. "vault:trinity/email/provider-key" — never a raw secret. */
  credentialRef?: string;
  /** Minimal scopes, e.g. ["send:email"]. Wildcards/admin are rejected. */
  credentialScopes?: string[];
  auth?: { spf: DnsAuthCheck; dkim: DnsAuthCheck; dmarc: DnsAuthCheck };
  bounceHandling?: boolean;
  suppressionHandling?: boolean;
  unsubscribeHandling?: boolean;
  webhook?: {
    signingSecretRef?: string;
    algorithm?: string;
    replayWindowSeconds?: number;
  };
  accountType?: "transactional" | "dedicated_marketing" | "consumer_subscription";
  /** Unattended/automated sending through this account. */
  unattendedUse?: boolean;
  [extra: string]: unknown;
}

export interface EmailInfrastructureDescriptor {
  businessId: string;
  provider: string;
  sendingDomain: string | undefined;
  credentialRef: string | undefined;
  status: "ready" | "not_configured" | "blocked";
  issues: string[];
  /** Actionable setup steps when not_configured/blocked. */
  setupInstructions: string[];
}

const CREDENTIAL_REF_RE = /^(vault|secret-ref|env):[A-Za-z0-9][A-Za-z0-9/_.\-]*$/;

export function assertCredentialReference(ref: string, field: string): string {
  const trimmed = ref.trim();
  if (!CREDENTIAL_REF_RE.test(trimmed) || /sk-|password|secret=/i.test(trimmed)) {
    throw new ValidationError(
      `${field} must be a scoped credential reference (vault:…, secret-ref:… or env:…), never a raw secret value`,
    );
  }
  return trimmed;
}

export function describeEmailInfrastructure(input: EmailInfrastructureInput): EmailInfrastructureDescriptor {
  assertNoAbuseConfig(input, "emailInfrastructure");
  assertNonEmpty(input.businessId, "businessId");
  assertNonEmpty(input.provider, "provider");

  const issues: string[] = [];
  const setup: string[] = [];
  let blocked = false;

  if (input.credentialRef !== undefined) assertCredentialReference(input.credentialRef, "credentialRef");
  if (input.webhook?.signingSecretRef !== undefined) {
    assertCredentialReference(input.webhook.signingSecretRef, "webhook.signingSecretRef");
  }
  for (const scope of input.credentialScopes ?? []) {
    if (scope === "*" || /admin|full[_-]?access/i.test(scope)) {
      blocked = true;
      issues.push(`credential scope '${scope}' is over-privileged; use a minimal scoped credential (e.g. send:email for one domain)`);
    }
  }
  if (input.accountType === "consumer_subscription" && input.unattendedUse) {
    blocked = true;
    issues.push("unattended automated sending through a consumer subscription account is prohibited; use a dedicated transactional/marketing provider account");
  }
  if (input.webhook?.algorithm !== undefined && input.webhook.algorithm !== "hmac-sha256") {
    blocked = true;
    issues.push(`webhook algorithm '${input.webhook.algorithm}' is not accepted; use hmac-sha256`);
  }

  if (!input.sendingDomain?.trim()) {
    issues.push("sendingDomain is not configured");
    setup.push("Configure one owned sending domain for this business (no domain rotation).");
  }
  if (!input.credentialRef) {
    issues.push("credentialRef is not configured");
    setup.push("Store a scoped provider credential in the vault and pass its reference (vault:…).");
  }
  if (!input.credentialScopes || input.credentialScopes.length === 0) {
    issues.push("credentialScopes are not declared");
    setup.push("Declare the minimal credential scopes granted to this integration.");
  }
  const auth = input.auth;
  for (const name of ["spf", "dkim", "dmarc"] as const) {
    const result = auth?.[name];
    if (!result || result.status === "not_checked") {
      issues.push(`${name.toUpperCase()} has not been checked`);
      setup.push(`Publish and verify the ${name.toUpperCase()} record for the sending domain, then supply the check result with an evidence reference.`);
    } else if (result.status === "fail") {
      blocked = true;
      issues.push(`${name.toUpperCase()} check failed`);
      setup.push(`Fix the ${name.toUpperCase()} record; sending stays blocked until it passes.`);
    } else if (!result.evidenceRef?.trim() || !result.checkedAt?.trim()) {
      issues.push(`${name.toUpperCase()} pass claimed without checkedAt/evidenceRef`);
      setup.push(`Supply when ${name.toUpperCase()} was checked and an evidence reference for the result.`);
    }
  }
  if (!input.bounceHandling) { issues.push("bounce handling is not configured"); setup.push("Wire bounce events into the suppression list."); }
  if (!input.suppressionHandling) { issues.push("suppression handling is not configured"); setup.push("Check the suppression list before every send."); }
  if (!input.unsubscribeHandling) { issues.push("unsubscribe handling is not configured"); setup.push("Process unsubscribes immediately and honor them across channels."); }
  if (!input.webhook?.signingSecretRef) {
    issues.push("webhook signing secret reference is not configured");
    setup.push("Configure HMAC-SHA256 webhook signing and pass the secret by reference.");
  }

  return {
    businessId: input.businessId,
    provider: input.provider,
    sendingDomain: input.sendingDomain?.trim() || undefined,
    credentialRef: input.credentialRef,
    status: blocked ? "blocked" : issues.length > 0 ? "not_configured" : "ready",
    issues,
    setupInstructions: setup,
  };
}

// ---------------------------------------------------------------------------
// Signed webhooks: HMAC + replay protection + idempotent processing
// ---------------------------------------------------------------------------

/** Deterministic signing helper (fixtures/tests and provider-side checks). */
export function signWebhookPayload(secret: string, payload: string, timestampSeconds: number): string {
  const mac = createHmac("sha256", secret).update(`${timestampSeconds}.${payload}`).digest("hex");
  return `sha256=${mac}`;
}

export interface WebhookVerificationInput {
  secret: string;
  payload: string;
  signatureHeader: string | undefined;
  timestampSeconds: number | undefined;
  nowSeconds: number;
  replayWindowSeconds?: number;
}

export interface WebhookVerification {
  valid: boolean;
  reason: "ok" | "missing_signature" | "missing_timestamp" | "stale_timestamp" | "bad_signature";
}

export function verifySignedWebhook(input: WebhookVerificationInput): WebhookVerification {
  if (!input.signatureHeader?.trim()) return { valid: false, reason: "missing_signature" };
  if (input.timestampSeconds === undefined || !Number.isFinite(input.timestampSeconds)) {
    return { valid: false, reason: "missing_timestamp" };
  }
  const window = input.replayWindowSeconds ?? 300;
  if (Math.abs(input.nowSeconds - input.timestampSeconds) > window) {
    return { valid: false, reason: "stale_timestamp" };
  }
  const expected = signWebhookPayload(input.secret, input.payload, input.timestampSeconds);
  const provided = input.signatureHeader.trim().startsWith("sha256=")
    ? input.signatureHeader.trim()
    : `sha256=${input.signatureHeader.trim()}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: "bad_signature" };
  }
  return { valid: true, reason: "ok" };
}

/** Idempotent event processing: a seen event id is never applied twice. */
export class IdempotentEventProcessor {
  private readonly seen = new Set<string>();

  public has(eventId: string): boolean {
    return this.seen.has(eventId);
  }

  public process<T>(eventId: string, handler: () => T): { processed: boolean; duplicate: boolean; result?: T } {
    assertNonEmpty(eventId, "eventId");
    if (this.seen.has(eventId)) return { processed: false, duplicate: true };
    const result = handler(); // only mark seen after success: failures stay retryable
    this.seen.add(eventId);
    return { processed: true, duplicate: false, result };
  }
}

export type EmailEventType = "delivered" | "hard_bounce" | "soft_bounce" | "complaint" | "unsubscribe" | "open" | "click";

export interface EmailEvent {
  id: string;
  businessId: string;
  type: EmailEventType;
  recipientKey: string;
  occurredAt: string;
}

/**
 * Apply a provider email event exactly once. Hard bounces, complaints and
 * unsubscribes write to the suppression list immediately. No live email is
 * involved; this is pure event handling.
 */
export function processEmailEvent(
  event: EmailEvent,
  suppressionList: SuppressionList,
  processor: IdempotentEventProcessor,
): { processed: boolean; duplicate: boolean; suppressionAdded: boolean } {
  let suppressionAdded = false;
  const outcome = processor.process(event.id, () => {
    const reason: SuppressionReason | undefined =
      event.type === "hard_bounce" ? "hard_bounce"
      : event.type === "complaint" ? "complaint"
      : event.type === "unsubscribe" ? "unsubscribe"
      : undefined;
    if (reason) {
      suppressionList.add({
        businessId: event.businessId,
        contactKey: event.recipientKey,
        channel: reason === "hard_bounce" ? "email" : "all",
        reason,
        source: `email_event:${event.id}`,
        recordedAt: event.occurredAt,
      });
      suppressionAdded = true;
    }
  });
  return { processed: outcome.processed, duplicate: outcome.duplicate, suppressionAdded };
}
