/**
 * Layer 13 — Provider commissioning states (sandbox, fail-closed).
 *
 * Reuses deployment-readiness runProviderRoundtrip + ROUNDTRIP_STEPS
 * (mock transports, ambiguous POST = reconciliation_required, zero
 * retries) and credentialPresenceReport (names only, never values).
 * States are honest: not_configured / sandbox_verified / live_verified.
 * live_verified can only be reached through a live roundtrip with
 * credentials present AND owner approval; claiming it any other way is
 * rejected. Kill switch blocks every mode. Live transport is never
 * touched without credentials + approval (tested).
 */
import { ValidationError } from "../../errors/app-error.js";
import {
  runProviderRoundtrip, credentialPresenceReport,
  type RoundtripProvider, type RoundtripTransport,
} from "../platform/deployment-readiness.js";
import type { CapabilityCardRegistry, VerificationState } from "./cards.js";

export interface ProviderCommissioning {
  provider: string;
  capabilityId: string;
  roundtripProvider: RoundtripProvider | null;
  state: VerificationState;
  credentialNames: readonly string[];
  credentialsPresent: boolean;
  killSwitchEngaged: boolean;
  health: "unknown" | "sandbox_ok" | "blocked";
  quota: { limit: number | null; used: number | null; note: string };
  lastVerifiedDate: string | null;
  nextActionOwner: "owner" | "agent" | "none";
}

const ROUNDTRIP_BY_CAPABILITY: Record<string, RoundtripProvider> = {
  "apify.research": "apify",
  "ltx.promo_video": "ltx",
  "ghl.crm": "ghl",
  "stripe.checkout": "stripe",
  "omniroute.qwen4": "omniroute_qwen4",
  "youtube.publish": "youtube",
  "telegram.notify": "telegram",
};

export class CommissioningRegistry {
  private readonly records = new Map<string, ProviderCommissioning>();

  public constructor(registry: CapabilityCardRegistry, env: Record<string, string | undefined> = {}) {
    for (const card of registry.list()) {
      const presence = credentialPresenceReport(
        Object.fromEntries(card.credentialNames.map((n) => [n, env[n]])),
        [...card.credentialNames],
      );
      const present = presence.every((p) => p.present);
      this.records.set(card.id, {
        provider: card.provider, capabilityId: card.id,
        roundtripProvider: ROUNDTRIP_BY_CAPABILITY[card.id] ?? null,
        // Honest initial state: card's sandbox state only; never live.
        state: card.verificationState === "live_verified" ? "sandbox_verified" : card.verificationState,
        credentialNames: card.credentialNames,
        credentialsPresent: present,
        killSwitchEngaged: false,
        health: present ? "unknown" : "blocked",
        quota: { limit: null, used: null, note: "quota unknown until commissioning readback" },
        lastVerifiedDate: card.verificationDate,
        nextActionOwner: card.nextActionOwner,
      });
    }
  }

  public get(capabilityId: string): ProviderCommissioning {
    const r = this.records.get(capabilityId);
    if (!r) throw new ValidationError(`unknown capability ${capabilityId}`);
    return structuredClone(r);
  }

  public list(): ProviderCommissioning[] {
    return [...this.records.values()].map((r) => structuredClone(r));
  }

  public setKillSwitch(capabilityId: string, engaged: boolean): ProviderCommissioning {
    const r = this.mustGet(capabilityId);
    r.killSwitchEngaged = engaged;
    if (engaged) r.health = "blocked";
    return structuredClone(r);
  }

  /** Fake live_verified is rejected: only a live roundtrip may set it. */
  public claimState(capabilityId: string, state: VerificationState): never {
    this.mustGet(capabilityId);
    throw new ValidationError(
      `commissioning state for ${capabilityId} cannot be claimed as ${state}; it is earned only by roundtrip evidence`,
    );
  }

  /**
   * Run commissioning. Sandbox uses the injected mock transport. Live
   * requires credentials present + owner approval + kill switch off;
   * otherwise the transport is never touched and state stays honest.
   */
  public async commission(input: {
    capabilityId: string;
    mode: "sandbox" | "live";
    ownerApproved: boolean;
    transport: RoundtripTransport;
    now?: Date;
  }): Promise<ProviderCommissioning & { roundtripStatus: string; reason: string; retries: number }> {
    const r = this.mustGet(input.capabilityId);
    if (r.killSwitchEngaged) {
      return { ...structuredClone(r), roundtripStatus: "blocked_kill_switch", reason: "kill switch engaged; transport untouched", retries: 0 };
    }
    if (!r.roundtripProvider) {
      // Marketplace cards have no roundtrip harness: sandbox state stands,
      // live stays blocked-owner. No fabricated verification.
      return { ...structuredClone(r), roundtripStatus: "no_roundtrip_harness",
        reason: "no provider roundtrip harness for this capability; live verification blocked-owner", retries: 0 };
    }
    if (input.mode === "live" && (!r.credentialsPresent || !input.ownerApproved)) {
      return { ...structuredClone(r), roundtripStatus: "blocked_owner",
        reason: !r.credentialsPresent
          ? `credentials not stored (names: ${r.credentialNames.join(", ")}); live transport untouched`
          : "live commissioning not owner-approved; live transport untouched",
        retries: 0 };
    }
    const result = await runProviderRoundtrip({
      provider: r.roundtripProvider, mode: input.mode,
      credentialsPresent: r.credentialsPresent, ownerApproved: input.ownerApproved,
      transport: input.transport,
    });
    if (result.status === "sandbox_verified" || result.status === "live_verified") {
      r.state = result.status;
      r.health = "sandbox_ok";
      r.lastVerifiedDate = (input.now ?? new Date()).toISOString().slice(0, 10);
      r.nextActionOwner = result.status === "live_verified" ? "none" : "owner";
    }
    return { ...structuredClone(r), roundtripStatus: result.status, reason: result.reason, retries: result.retries };
  }

  private mustGet(capabilityId: string): ProviderCommissioning {
    const r = this.records.get(capabilityId);
    if (!r) throw new ValidationError(`unknown capability ${capabilityId}`);
    return r;
  }
}

/** Deterministic mock transport for sandbox commissioning/evals. */
export class MockRoundtripTransport implements RoundtripTransport {
  public calls: string[] = [];
  private readonly failAtStep: string | null;
  public constructor(opts?: { failAtStep?: string }) {
    this.failAtStep = opts?.failAtStep ?? null;
  }
  public async runStep(provider: RoundtripProvider, step: string): Promise<{ ref: string }> {
    this.calls.push(`${provider}:${step}`);
    if (this.failAtStep === step) throw new Error("ambiguous_timeout_unknown_outcome");
    return { ref: `mock-readback:${provider}:${step}` };
  }
}
