import { describe, expect, it } from "vitest";
import {
  ArchitectureGovernanceRegistrySchema,
  resolveArchitectureGovernanceLogicalPath,
  summarizeArchitectureGovernance,
} from "../src/architecture-governance.js";

const VALID_REGISTRY = {
  version: 1,
  blueprint: "TRIAPP-V5 test fixture",
  rule: "logical paths map to native equivalents",
  excluded: ["atome", "lex", "personal"],
  areas: [
    {
      id: "specialist-registry-123",
      disposition: "retain",
      nativePaths: ["intelligence/agents", "apps/api/src/modules/agents"],
    },
    {
      id: "commercial-engine",
      disposition: "partial",
      nativePaths: ["apps/api/src/modules/commerce"],
    },
    {
      id: "upstream-candidates-45",
      disposition: "register-only",
      nativePaths: ["scripts/license-scan.mjs"],
    },
  ],
};

describe("architecture governance registry", () => {
  it("validates and summarizes honestly: partial never inflates implemented", () => {
    const registry = ArchitectureGovernanceRegistrySchema.parse(VALID_REGISTRY);
    const summary = summarizeArchitectureGovernance(registry);
    expect(summary.totalAreas).toBe(3);
    expect(summary.counts).toEqual({
      retain: 1,
      partial: 1,
      "register-only": 1,
      missing: 0,
    });
    expect(summary.organizedPct).toBe(100);
    expect(summary.implementedAreas).toBe(1);
    expect(summary.implementedPct).toBe(33);
    expect(
      resolveArchitectureGovernanceLogicalPath("packages/enterprise-contracts"),
    ).toBe("packages/contracts");
    expect(
      resolveArchitectureGovernanceLogicalPath("apps/api/src/modules/nexus"),
    ).toBe("apps/api/src/modules/nexus");
  });

  it("rejects stale external-lane dispositions, walled paths and duplicate areas", () => {
    const stale = structuredClone(VALID_REGISTRY);
    stale.areas[0]!.disposition = "external-lane-pr103";
    expect(
      ArchitectureGovernanceRegistrySchema.safeParse(stale).success,
    ).toBe(false);

    const walled = structuredClone(VALID_REGISTRY);
    walled.areas[1]!.nativePaths = ["businesses/atome/customers"];
    expect(
      ArchitectureGovernanceRegistrySchema.safeParse(walled).success,
    ).toBe(false);

    const duplicate = structuredClone(VALID_REGISTRY);
    duplicate.areas[1]!.id = duplicate.areas[0]!.id;
    expect(
      ArchitectureGovernanceRegistrySchema.safeParse(duplicate).success,
    ).toBe(false);

    const missingExcluded = structuredClone(VALID_REGISTRY);
    missingExcluded.excluded = ["atome", "personal"];
    expect(
      ArchitectureGovernanceRegistrySchema.safeParse(missingExcluded).success,
    ).toBe(false);
  });
});
