import { z } from "zod";

/**
 * Architecture governance contract for the Blueprint V5 conformance
 * registry (docs/enterprise/blueprint-conformance.json).
 *
 * Rules enforced here and in CI (scripts/ci-guards.mjs):
 * - Dispositions are honest and closed: a merged lane is "retain", never a
 *   stale lane label.
 * - Walled businesses (Atomé, LEX, personal) never appear as native paths.
 * - Organized (mapped to a native equivalent) is never conflated with
 *   implemented (retain); partial areas never inflate the implemented %.
 */

export const ArchitectureGovernanceDispositionSchema = z.enum([
  "retain",
  "partial",
  "register-only",
  "missing",
]);

export type ArchitectureGovernanceDisposition = z.infer<
  typeof ArchitectureGovernanceDispositionSchema
>;

export const ARCHITECTURE_GOVERNANCE_WALLED_SEGMENTS = [
  "atome",
  "lex",
  "personal",
] as const;

export function isArchitectureGovernanceWalledPath(path: string): boolean {
  const segments = path.toLowerCase().split(/[^a-z0-9]+/);
  return segments.some((segment) =>
    (ARCHITECTURE_GOVERNANCE_WALLED_SEGMENTS as readonly string[]).includes(
      segment,
    ),
  );
}

/**
 * Blueprint logical paths rename to native equivalents; the blueprint tree
 * is never scaffolded as empty duplicate directories.
 */
export const ARCHITECTURE_GOVERNANCE_LOGICAL_RENAMES: Readonly<
  Record<string, string>
> = {
  "intelligence/agents": "intelligence/agents",
  "packages/enterprise-contracts": "packages/contracts",
  "skills/registry": "apps/api/src/modules/skills",
  "company-brain/memory": "apps/api/src/modules/company-brain",
  "businesses/business-id": "businesses",
};

export function resolveArchitectureGovernanceLogicalPath(
  logicalPath: string,
): string {
  return ARCHITECTURE_GOVERNANCE_LOGICAL_RENAMES[logicalPath] ?? logicalPath;
}

export const ArchitectureGovernanceAreaSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  disposition: ArchitectureGovernanceDispositionSchema,
  nativePaths: z.array(z.string().min(1)).min(1),
});

export type ArchitectureGovernanceArea = z.infer<
  typeof ArchitectureGovernanceAreaSchema
>;

export const ArchitectureGovernanceRegistrySchema = z
  .object({
    version: z.literal(1),
    blueprint: z.string().min(1),
    rule: z.string().min(1),
    excluded: z.array(z.string().min(1)).min(1),
    areas: z.array(ArchitectureGovernanceAreaSchema).min(1),
  })
  .superRefine((registry, ctx) => {
    for (const walled of ARCHITECTURE_GOVERNANCE_WALLED_SEGMENTS) {
      if (!registry.excluded.includes(walled)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `excluded list missing ${walled}`,
          path: ["excluded"],
        });
      }
    }
    const seenIds = new Set<string>();
    registry.areas.forEach((area, index) => {
      if (seenIds.has(area.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate area ${area.id}`,
          path: ["areas", index, "id"],
        });
      }
      seenIds.add(area.id);
      const seenPaths = new Set<string>();
      for (const nativePath of area.nativePaths) {
        if (seenPaths.has(nativePath)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${area.id}: duplicate native path ${nativePath}`,
            path: ["areas", index, "nativePaths"],
          });
        }
        seenPaths.add(nativePath);
        if (isArchitectureGovernanceWalledPath(nativePath)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${area.id}: walled business path ${nativePath}`,
            path: ["areas", index, "nativePaths"],
          });
        }
      }
    });
    const renameTargets = Object.values(
      ARCHITECTURE_GOVERNANCE_LOGICAL_RENAMES,
    );
    if (new Set(renameTargets).size !== renameTargets.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "logical rename map has duplicate native targets",
        path: ["areas"],
      });
    }
  });

export type ArchitectureGovernanceRegistry = z.infer<
  typeof ArchitectureGovernanceRegistrySchema
>;

export interface ArchitectureGovernanceSummary {
  totalAreas: number;
  counts: Record<ArchitectureGovernanceDisposition, number>;
  organizedAreas: number;
  organizedPct: number;
  implementedAreas: number;
  implementedPct: number;
}

export function summarizeArchitectureGovernance(
  registry: ArchitectureGovernanceRegistry,
): ArchitectureGovernanceSummary {
  const counts: Record<ArchitectureGovernanceDisposition, number> = {
    retain: 0,
    partial: 0,
    "register-only": 0,
    missing: 0,
  };
  let organizedAreas = 0;
  for (const area of registry.areas) {
    counts[area.disposition] += 1;
    if (area.nativePaths.length > 0) organizedAreas += 1;
  }
  const totalAreas = registry.areas.length;
  const pct = (part: number): number =>
    totalAreas === 0 ? 0 : Math.round((part / totalAreas) * 100);
  return {
    totalAreas,
    counts,
    organizedAreas,
    organizedPct: pct(organizedAreas),
    implementedAreas: counts.retain,
    implementedPct: pct(counts.retain),
  };
}
