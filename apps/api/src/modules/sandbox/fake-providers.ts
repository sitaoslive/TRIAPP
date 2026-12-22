import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Tier-1 sandbox fake providers. Recorded-shape replies only; no real
 * provider is ever contacted. Failure injection via POST /__control/fail
 * {provider, mode: "429"|"500"|"timeout"|"duplicate-webhook", times}.
 */
export const FAKE_PROVIDERS = [
  "ghl", "stripe", "supabase-auth", "youtube", "telegram", "apify",
  "ltx", "elevenlabs", "firebase", "marketplaces", "omniroute",
] as const;
export type FakeProvider = (typeof FAKE_PROVIDERS)[number];

export interface RecordedRequest {
  provider: string; method: string; path: string;
  headers: Record<string, string | undefined>; body: unknown; at: string;
}

type FailMode = "429" | "500" | "timeout" | "duplicate-webhook";

type Body = Record<string, unknown> | null;
const asBody = (b: unknown): Body => (b && typeof b === "object" ? (b as Record<string, unknown>) : null);
const SHAPES: Record<FakeProvider, (body: Body) => Record<string, unknown>> = {
  ghl: (b) => ({ id: `ghl_sandbox_${b?.email ? "contact" : "record"}_1`, locationId: "sandbox-location", status: "sandbox_recorded", synthetic: true }),
  stripe: (b) => ({ id: "cs_test_sandbox_1", object: "checkout.session", livemode: false, amount_total: typeof b?.amount_total === "number" ? b.amount_total : 1300, currency: "usd", payment_status: "unpaid", synthetic: true }),
  "supabase-auth": () => ({ user: { id: "sandbox-owner", email: "owner@sandbox.invalid" }, session: null, synthetic: true }),
  youtube: () => ({ items: [], synthetic: true, note: "sandbox fake; no channel connected" }),
  telegram: () => ({ ok: true, result: { message_id: 1 }, synthetic: true }),
  apify: () => ({ data: { id: "sandbox-run-1", status: "SUCCEEDED", defaultDatasetId: "sandbox-dataset" }, synthetic: true }),
  ltx: () => ({ id: "sandbox-video-job-1", status: "queued", synthetic: true }),
  elevenlabs: () => ({ audio: null, synthetic: true, note: "no audio generated in sandbox" }),
  firebase: () => ({ name: "projects/sandbox/messages/1", synthetic: true }),
  marketplaces: () => ({ listings: [], synthetic: true }),
  omniroute: () => ({ model: "sandbox/free-model", choices: [{ message: { content: "sandbox reply" } }], usage: { cost_cents: 0 }, synthetic: true }),
};

export class FakeProviderServer {
  readonly requests: RecordedRequest[] = [];
  private failures = new Map<string, { mode: FailMode; times: number }>();
  private server: Server | null = null;
  baseUrl = "";

  injectFailure(provider: string, mode: FailMode, times = 1): void {
    this.failures.set(provider, { mode, times });
  }
  requestsFor(provider: string): RecordedRequest[] {
    return this.requests.filter((r) => r.provider === provider);
  }

  async start(): Promise<string> {
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      let body: unknown = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString() || "null"); } catch { body = null; }
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (url.pathname === "/__control/fail" && req.method === "POST") {
        const b = asBody(body) ?? {};
        this.injectFailure(String(b.provider), String(b.mode) as FailMode, Number(b.times ?? 1));
        return send(200, { ok: true });
      }
      if (url.pathname === "/__control/requests") return send(200, { requests: this.requests });
      const provider = url.pathname.split("/")[1] ?? "";
      if (!(FAKE_PROVIDERS as readonly string[]).includes(provider)) {
        return send(404, { error: { code: "UNKNOWN_FAKE_PROVIDER", provider } });
      }
      this.requests.push({
        provider, method: req.method ?? "GET", path: url.pathname,
        headers: { "idempotency-key": req.headers["idempotency-key"] as string | undefined },
        body, at: new Date().toISOString(),
      });
      const fail = this.failures.get(provider);
      if (fail && fail.times > 0) {
        fail.times -= 1;
        if (fail.mode === "429") return send(429, { error: { code: "RATE_LIMITED", synthetic: true } });
        if (fail.mode === "500") return send(500, { error: { code: "PROVIDER_500", synthetic: true } });
        if (fail.mode === "timeout") { await new Promise((r) => setTimeout(r, 1500)); return send(504, { error: { code: "TIMEOUT" } }); }
        // duplicate-webhook: fall through, caller delivers twice; shape marks it
        return send(200, { ...SHAPES[provider as FakeProvider](asBody(body)), duplicate_delivery: true });
      }
      return send(200, SHAPES[provider as FakeProvider](asBody(body)));
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    const { port } = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${port}`;
    return this.baseUrl;
  }

  providerUrl(provider: FakeProvider): string { return `${this.baseUrl}/${provider}`; }

  /** Stripe-shaped signed webhook headers for sandbox delivery to the API. */
  stripeWebhook(payload: unknown, secret: string, timestampSeconds: number): { body: string; signature: string } {
    const body = JSON.stringify(payload);
    const sig = createHmac("sha256", secret).update(`${timestampSeconds}.${body}`).digest("hex");
    return { body, signature: `t=${timestampSeconds},v1=${sig}` };
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }
}

/** Real provider hosts that must never be contacted from the sandbox. */
export const REAL_PROVIDER_HOSTS = [
  "api.stripe.com", "services.leadconnectorhq.com", "rest.gohighlevel.com",
  "www.googleapis.com", "api.telegram.org", "api.apify.com",
  "api.elevenlabs.io", "fcm.googleapis.com", "api.openai.com",
  "api.anthropic.com", "supabase.co",
] as const;

export class EgressBlockedError extends Error {
  constructor(public readonly url: string) {
    super(`Sandbox egress blocked: ${url} is not on the allowlist (fakes + loopback only)`);
    this.name = "EgressBlockedError";
  }
}

/** Fetch wrapper enforcing the sandbox egress allowlist. */
export function sandboxFetch(allowedBaseUrls: string[], inner: typeof fetch = fetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    const allowed = loopback || allowedBaseUrls.some((b) => url.href.startsWith(b));
    const realHost = REAL_PROVIDER_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
    if (!allowed || realHost) throw new EgressBlockedError(url.href);
    return inner(input as string, init);
  }) as typeof fetch;
}
