import { z } from "zod";
import { ValidationError, PolicyBlockedError } from "../../errors/app-error.js";
import type { VerifiedModelDescriptor } from "./model-gateway.js";

/** Server-controlled reviewed pricing/capabilities; discovery alone does not prove either. */
const PolicySchema = z.object({
  modelId: z.string().min(1).max(160),
  family: z.string().min(1).max(80),
  tier: z.enum(["routine", "standard", "reasoning"]),
  contextWindow: z.number().int().min(256).max(10000000),
  maxOutputTokens: z.number().int().min(1).max(65536),
  usdMicrosPerMillionTokens: z.number().int().min(1).max(1000000000),
  maxCostCentsPerCall: z.number().int().min(1).max(500),
  supportsTools: z.boolean(),
  supportsStructuredOutput: z.boolean(),
  evidence: z.string().min(1).max(300),
  validUntil: z.string().datetime(),
}).strict().refine(p => p.maxOutputTokens < p.contextWindow, "Output must fit context");

export type NeokensModelPolicy = z.infer<typeof PolicySchema>;
export function parseNeokensPolicy(raw?: string): NeokensModelPolicy[] {
  if (!raw) return [];
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new ValidationError("Invalid Neokens reviewed model policy JSON"); }
  const parsed = z.array(PolicySchema).max(500).safeParse(value);
  if (!parsed.success) throw new ValidationError("Invalid Neokens reviewed model policy");
  if (new Set(parsed.data.map(p => p.modelId)).size !== parsed.data.length) throw new ValidationError("Duplicate Neokens model policy");
  return parsed.data;
}

const CatalogueSchema = z.object({ data: z.array(z.object({ id: z.string().min(1).max(160) })).max(10000) });
export interface CatalogueSnapshot {
  fetchedAt: string;
  expiresAt: string;
  models: Array<{ modelId: string; family: string | null; routingStatus: "eligible" | "unreviewed" | "expired"; policyValidUntil: string | null }>;
}

/** One shared, bounded, short-lived authenticated catalogue per backend replica. */
export class NeokensCatalogue {
  private snapshot: CatalogueSnapshot | undefined;
  private inFlight: Promise<CatalogueSnapshot> | undefined;
  constructor(private readonly load: () => Promise<unknown>, private readonly policies: readonly NeokensModelPolicy[], private readonly ttlMs = 300000, private readonly clock = () => Date.now(), private readonly provider = "neokens") {}

  public async refresh(): Promise<CatalogueSnapshot> {
    if (this.snapshot && this.clock() < Date.parse(this.snapshot.expiresAt)) return { ...this.snapshot, models: this.snapshot.models.map(m => m.policyValidUntil && Date.parse(m.policyValidUntil) <= this.clock() ? { ...m, routingStatus: "expired" as const } : m) };
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.reload().finally(() => { this.inFlight = undefined; });
    return this.inFlight;
  }

  private async reload(): Promise<CatalogueSnapshot> {
    try {
      const parsed = CatalogueSchema.safeParse(await this.load());
      if (!parsed.success) throw new ValidationError("Invalid Neokens catalogue response");
      const now = this.clock();
      const ids = [...new Set(parsed.data.data.map(m => m.id))].sort();
      const models = ids.map(modelId => {
        const p = this.policies.find(x => x.modelId === modelId);
        return { modelId, family: p?.family ?? null, routingStatus: !p ? "unreviewed" as const : Date.parse(p.validUntil) <= now ? "expired" as const : "eligible" as const, policyValidUntil: p?.validUntil ?? null };
      });
      this.snapshot = { fetchedAt: new Date(now).toISOString(), expiresAt: new Date(now + this.ttlMs).toISOString(), models };
      return this.snapshot;
    } catch {
      // Never route from an expired catalogue after authentication or network failure.
      this.snapshot = undefined;
      throw new PolicyBlockedError("Authenticated model catalogue unavailable", "TRANSPORT_UNCONFIGURED", 503);
    }
  }

  public verifiedModels(): VerifiedModelDescriptor[] {
    if (!this.snapshot || this.clock() >= Date.parse(this.snapshot.expiresAt)) return [];
    const ids = new Set(this.snapshot.models.map(m => m.modelId));
    return this.policies.filter(p => ids.has(p.modelId) && this.clock() < Date.parse(p.validUntil)).map(p => ({
      provider: this.provider, ...(this.provider === "omniroute" ? { freeOnly: true } : {}), modelId: p.modelId, tier: p.tier, catalogueVerified: true,
      supportsTools: p.supportsTools, supportsStructuredOutput: p.supportsStructuredOutput,
      maxCostCentsPerCall: p.maxCostCentsPerCall, contextWindow: p.contextWindow,
      maxOutputTokens: p.maxOutputTokens, usdMicrosPerMillionTokens: p.usdMicrosPerMillionTokens,
    }));
  }
}
