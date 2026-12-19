import { z } from "zod";
import { ValidationError } from "../../errors/app-error.js";
const FreePolicy = z.object({
 modelId: z.string().regex(/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:/-]+$/).max(160).refine(id => !/^(auto|combo|router)\//i.test(id)),
 responseModelId: z.string().min(1).max(200),
 family: z.string().min(1).max(80), tier: z.enum(["routine","standard","reasoning"]),
 contextWindow: z.number().int().min(256).max(10000000), maxOutputTokens: z.number().int().min(1).max(65536),
 evidence: z.string().min(1).max(300), validUntil: z.string().datetime(),
 hardZeroOverage: z.literal(true), providerTermsReviewed: z.literal(true),
}).strict().refine(p => p.maxOutputTokens < p.contextWindow);
export type OmniFreePolicy = z.infer<typeof FreePolicy>;
export function parseOmniFreePolicy(raw?: string): OmniFreePolicy[] {
 if (!raw) return [];
 let value: unknown;
 try { value = JSON.parse(raw); } catch { throw new ValidationError("Invalid OmniRoute free policy JSON"); }
 const parsed = z.array(FreePolicy).max(500).safeParse(value);
 if (!parsed.success || new Set(parsed.data.map(p=>p.modelId)).size !== parsed.data.length) throw new ValidationError("Invalid or duplicate OmniRoute free model policy");
 return parsed.data;
}
