import { ValidationError } from "../../errors/app-error.js";

/**
 * C-018 SSRF defense for every outbound call that may carry credentials.
 * Rules (fail-closed, no exceptions outside the test sandbox):
 *  - https only; no embedded credentials; no fragments;
 *  - no loopback/private/link-local/CGNAT/reserved/documentation IPs,
 *    no localhost/*.local/*.internal/*.home.arpa names, no bare hostnames;
 *  - known providers must match their host allowlist (exact host or
 *    subdomain of an allowlisted suffix); unknown providers must match
 *    TRINITY_PROVIDER_HOST_ALLOWLIST when that env is set.
 * The single exception: NODE_ENV=test may use http://127.0.0.1 / localhost
 * mock servers. That exception can never apply in staging/production
 * because it keys off the exact "test" value.
 */
export const PROVIDER_HOST_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  ghl: ["leadconnectorhq.com", "gohighlevel.com"],
  stripe: ["api.stripe.com"],
  elevenlabs: ["api.elevenlabs.io"],
  apify: ["api.apify.com"],
  render: ["api.render.com"],
  telegram: ["api.telegram.org"],
  supabase: ["supabase.co", "supabase.in"],
  youtube: ["googleapis.com", "youtube.com"],
  // OmniRoute/Neokens are operator-chosen gateways: no fixed vendor host is
  // known, so they fall through to the https-public + env allowlist rule.
};

function isPrivateIpv4(host: string): boolean | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return true;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) || // link-local incl. cloud metadata
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 51)) ||
    (a === 203 && b === 0) || a >= 224 // documentation/reserved/multicast
  );
}

function isPrivateIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h.includes(":")) return false;
  return (
    h === "::1" || h === "::" ||
    h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb") ||
    h.startsWith("fc") || h.startsWith("fd") || // unique-local
    h.startsWith("ff") || // multicast
    h.startsWith("::ffff:127.") || h.startsWith("::ffff:10.") ||
    h.startsWith("::ffff:192.168.") || h.startsWith("::ffff:169.254.")
  );
}

export function isTestLoopbackUrl(url: URL, env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "test" && url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]");
}

/** True when the URL is https to a public, non-internal host. */
export function isSafeOutboundUrl(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (isTestLoopbackUrl(url)) return true;
  if (url.protocol !== "https:") return false;
  if (url.username || url.password || url.hash) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") ||
      host.endsWith(".home.arpa") || host.endsWith(".invalid")) return false;
  if (isPrivateIpv6(host)) return false;
  const ipv4 = isPrivateIpv4(host);
  if (ipv4 !== null) return !ipv4;
  // Obfuscated IP forms (0x7f000001, 2130706433, 0177.0.0.1) and bare
  // single-label hostnames are never legitimate provider endpoints.
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return false;
  if (!host.includes(".")) return false;
  if (host.split(".").some((label) => /^0\d+$/.test(label))) return false;
  return true;
}

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function assertSafeOutboundUrl(
  raw: string,
  label: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let url: URL;
  try { url = new URL(trimmed); } catch {
    throw new ValidationError(`${label} baseUrl is not a valid URL (SSRF guard)`);
  }
  if (isTestLoopbackUrl(url, env)) return trimmed;
  if (!isSafeOutboundUrl(trimmed)) {
    throw new ValidationError(
      `${label} baseUrl must start with https:// to a public host without credentials (SSRF guard C-018)`,
    );
  }
  const providerKey = label.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const known = PROVIDER_HOST_ALLOWLIST[providerKey];
  const host = url.hostname.toLowerCase();
  if (known && !known.some((suffix) => hostMatches(host, suffix))) {
    throw new ValidationError(
      `${label} baseUrl host is not in the provider allowlist (SSRF guard C-018)`,
    );
  }
  if (!known) {
    const extra = env.TRINITY_PROVIDER_HOST_ALLOWLIST?.split(",")
      .map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (extra && extra.length > 0 && !extra.some((suffix) => hostMatches(host, suffix))) {
      throw new ValidationError(
        `${label} baseUrl host is not in TRINITY_PROVIDER_HOST_ALLOWLIST (SSRF guard C-018)`,
      );
    }
  }
  return trimmed;
}
