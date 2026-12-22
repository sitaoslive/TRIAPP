import type { TriEnvironment } from "./env";

export type BaseUrlResult = { ok: true; url: string } | { ok: false; reason: string };

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

/**
 * Mirrors TriApiClient.validateBaseUrl in the Kotlin app (C-018 SSRF guard): the bearer token only ever travels to
 * an https public host. Loopback over http is accepted in the sandbox environment only, for isolated testing.
 */
export function validateBaseUrl(raw: string, env: TriEnvironment): BaseUrlResult {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return { ok: false, reason: "Enter the server address." };
  const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(trimmed);
  if (!match) return { ok: false, reason: "The server address is not a valid web address." };
  const protocol = match[1]!.toLowerCase();
  const authority = match[2]!;
  if (authority.includes("@")) return { ok: false, reason: "The server address must not contain a user name or password." };
  if (authority.startsWith("[")) return { ok: false, reason: "IPv6 addresses are not allowed." };
  const host = authority.replace(/:\d+$/, "").toLowerCase();
  if (!host || host.includes(":")) return { ok: false, reason: "The server address is not a valid web address." };
  const loopback = LOOPBACK.has(host);
  if (loopback) {
    if (env !== "sandbox") return { ok: false, reason: "Local addresses are only allowed in the sandbox build." };
    return { ok: true, url: trimmed };
  }
  if (protocol !== "https") return { ok: false, reason: "The server address must start with https://" };
  if (!host.includes(".")) return { ok: false, reason: "The server address must be a public host name." };
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, reason: "Internal host names are not allowed." };
  }
  const parts = host.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : null));
  if (parts.length === 4 && parts.every((p) => p !== null)) {
    const a = parts[0]!;
    const b = parts[1]!;
    const privateIp =
      a === 0 || a === 10 || a === 127 || a >= 224 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
    if (privateIp) return { ok: false, reason: "Private network addresses are not allowed." };
  }
  return { ok: true, url: trimmed };
}
