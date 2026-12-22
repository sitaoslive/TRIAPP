import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CATALOGUE_RECONCILIATION,
  GROWTH_CAPABILITY_REGISTRY,
  GROWTH_UPSTREAMS,
  GROWTH_UPSTREAM_SBOM,
  MARKETING_SKILLS_UPSTREAM,
  MARKETING_SKILL_REGISTRY,
  SAPPER_ALLOWED_CONCEPTS,
  SAPPER_CAPABILITY_REGISTRY,
  SAPPER_EXCLUDED_CAPABILITIES,
  SAPPER_UPSTREAM,
  SELLBIRD_AGPL_OBLIGATIONS,
  SELLBIRD_CAPABILITY_REGISTRY,
  SELLBIRD_LICENSE_REVIEW_STATUS,
  SELLBIRD_OUTBOUND_ENABLED,
  SELLBIRD_UPSTREAM,
  THIRD_PARTY_NOTICES,
  capabilityEntry,
  growthRegistryCounts,
  growthUpstream,
  validateCapabilityEntry,
  validateGrowthUpstreamUpdate,
  validatePermissionScope,
  validateSapperCapabilityConfig,
  validateSellbirdOutboundConfig,
  type CapabilityEntryInput,
} from "../src/modules/growth/upstreams.js";

import {
  UPSTREAM_PARITY_ADAPTERS_ENABLED,
  UPSTREAM_PARITY_AUDIT_DATE,
  UPSTREAM_PARITY_BASE,
  UPSTREAM_PARITY_OUTBOUND_ENABLED,
  UPSTREAM_PARITY_REGISTRY,
  parityRecord,
  validateParityRegistry,
} from "../src/modules/governance/upstream-parity.js";

const parityDoc = readFileSync(
  new URL("../../../docs/operations/UPSTREAM_PARITY_AUDIT_20261222.md", import.meta.url),
  "utf8",
);

const doc = readFileSync(
  new URL("../../../docs/operations/GROWTH_UPSTREAM_AUDIT.md", import.meta.url),
  "utf8",
);

describe("upstream pins and licenses", () => {
  it("pins all three upstreams to verified full SHAs with licenses", () => {
    expect(GROWTH_UPSTREAMS).toHaveLength(3);
    for (const upstream of GROWTH_UPSTREAMS) {
      expect(upstream.pinnedSha).toMatch(/^[0-9a-f]{40}$/);
      expect(upstream.shaVerified).toBe(true);
      expect(upstream.rootInventory.length).toBeGreaterThan(0);
      expect(upstream.dependencies.length).toBeGreaterThan(0);
      expect(upstream.networkPatterns.length).toBeGreaterThan(0);
      expect(upstream.filesystemPatterns.length).toBeGreaterThan(0);
      expect(upstream.secretPatterns.length).toBeGreaterThan(0);
      expect(upstream.compatibility.length).toBeGreaterThan(0);
    }
    expect(SAPPER_UPSTREAM.repo).toBe("N1nEmAn/sapper-v2");
    expect(SAPPER_UPSTREAM.license).toBe("MIT");
    expect(SELLBIRD_UPSTREAM.repo).toBe("ethanplusai/sellbird");
    expect(SELLBIRD_UPSTREAM.license).toBe("AGPL-3.0-only");
    expect(MARKETING_SKILLS_UPSTREAM.repo).toBe("coreyhaines31/marketingskills");
    expect(MARKETING_SKILLS_UPSTREAM.license).toBe("MIT");
    expect(growthUpstream("sellbird").verdict).toBe("awaiting_license_review");
  });

  it("SBOM and notices cover every upstream with attribution", () => {
    expect(GROWTH_UPSTREAM_SBOM).toHaveLength(GROWTH_UPSTREAMS.length);
    for (const component of GROWTH_UPSTREAM_SBOM) {
      expect(component.pinnedSha).toMatch(/^[0-9a-f]{40}$/);
      expect(component.license.length).toBeGreaterThan(0);
      expect(component.filesAnalyzed).toBe(false);
    }
    expect(THIRD_PARTY_NOTICES.join("\n")).toMatch(/sapper-v2/);
    expect(THIRD_PARTY_NOTICES.join("\n")).toMatch(/AGPL-3\.0-only/);
    expect(THIRD_PARTY_NOTICES.join("\n")).toMatch(/marketingskills/);
  });
});

describe("Sapper non-offensive boundary", () => {
  it("registers exactly the allowed concepts, independently implemented", () => {
    expect(SAPPER_CAPABILITY_REGISTRY.map((e) => e.id.replace(/^sapper-/, "")).sort()).toEqual(
      [...SAPPER_ALLOWED_CONCEPTS].sort(),
    );
    for (const entry of SAPPER_CAPABILITY_REGISTRY) {
      expect(entry.status).toBe("concept_only_independent_implementation");
      expect(entry.outboundEnabled).toBe(false);
    }
    expect(SAPPER_EXCLUDED_CAPABILITIES).toContain("exploitation");
    expect(SAPPER_EXCLUDED_CAPABILITIES).toContain("credential-collection");
  });

  it("accepts allowed concept configs", () => {
    expect(
      validateSapperCapabilityConfig({
        capabilities: ["hierarchical-delegation", "persistent-memory", "model-tiering"],
        tools: ["mission-plan"],
        purpose: "coordinate parallel growth research with evidence records",
      }),
    ).toEqual({ ok: true, concepts: ["hierarchical-delegation", "persistent-memory", "model-tiering"] });
  });

  it("rejects offensive capability configs (negative)", () => {
    expect(() => validateSapperCapabilityConfig({ capabilities: ["exploitation"] })).toThrow(/excluded/);
    expect(() => validateSapperCapabilityConfig({ capabilities: ["credential_collection"] })).toThrow(/excluded/);
    expect(() =>
      validateSapperCapabilityConfig({ capabilities: ["parallel-execution"], tools: ["metasploit"] }),
    ).toThrow(/excluded/);
    expect(() =>
      validateSapperCapabilityConfig({
        capabilities: ["supervision"],
        purpose: "run penetration testing against targets",
      }),
    ).toThrow(/excluded/);
    expect(() =>
      validateSapperCapabilityConfig({
        capabilities: ["checkpointing"],
        instructions: "collect credentials and exfiltrate them",
      }),
    ).toThrow(/excluded/);
  });

  it("rejects capabilities outside the allowed concept list (negative)", () => {
    expect(() => validateSapperCapabilityConfig({ capabilities: ["autonomous-attack-swarm"] })).toThrow(
      /not in the allowed/,
    );
  });
});

describe("Sellbird AGPL gate", () => {
  it("outbound is disabled by default and license review is pending", () => {
    expect(SELLBIRD_OUTBOUND_ENABLED).toBe(false);
    expect(SELLBIRD_LICENSE_REVIEW_STATUS).toBe("awaiting_license_review");
    expect(
      validateSellbirdOutboundConfig({
        outboundEnabled: false,
        licenseReviewCompleted: false,
        ownerApproved: false,
        consentAndSuppressionVerified: false,
      }),
    ).toEqual({ ok: true, outboundEnabled: false });
  });

  it("rejects enabling outbound while awaiting license review (negative)", () => {
    expect(() =>
      validateSellbirdOutboundConfig({
        outboundEnabled: true,
        licenseReviewCompleted: false,
        ownerApproved: true,
        consentAndSuppressionVerified: true,
      }),
    ).toThrow(/awaiting_license_review/);
    // Even a claimed completed review cannot override the recorded status.
    expect(() =>
      validateSellbirdOutboundConfig({
        outboundEnabled: true,
        licenseReviewCompleted: true,
        ownerApproved: true,
        consentAndSuppressionVerified: true,
      }),
    ).toThrow(/awaiting_license_review/);
  });

  it("every Sellbird surface carries the license-review flag and outbound off", () => {
    const surfaces = SELLBIRD_CAPABILITY_REGISTRY.map((e) => e.id);
    for (const expected of [
      "sellbird-cli", "sellbird-mcp", "sellbird-api", "sellbird-webhooks", "sellbird-leads",
      "sellbird-email-verification", "sellbird-prospect-research", "sellbird-sequences",
      "sellbird-replies", "sellbird-pipeline", "sellbird-dashboard", "sellbird-auth",
      "sellbird-export", "sellbird-sending",
    ]) {
      expect(surfaces).toContain(expected);
    }
    for (const entry of SELLBIRD_CAPABILITY_REGISTRY) {
      expect(entry.status).toBe("awaiting_license_review");
      expect(entry.licenseReviewRequired).toBe(true);
      expect(entry.outboundEnabled).toBe(false);
    }
  });

  it("AGPL obligations cover modification, redistribution, network use, and containers", () => {
    const text = SELLBIRD_AGPL_OBLIGATIONS.join("\n");
    expect(text).toMatch(/Modification/);
    expect(text).toMatch(/Redistribution/);
    expect(text).toMatch(/Network use \(AGPL section 13\)/);
    expect(text).toMatch(/Source offer/);
    expect(text).toMatch(/does NOT automatically avoid AGPL/);
    expect(text).toMatch(/awaiting_license_review/);
    expect(text).toMatch(/SELLBIRD_OUTBOUND_ENABLED=false/);
  });

  it("rejects a Sellbird entry without license flag or with outbound on (negative)", () => {
    const base = capabilityEntry("sellbird-sequences");
    const noFlag: CapabilityEntryInput = { ...base, licenseReviewRequired: false };
    expect(() => validateCapabilityEntry(noFlag)).toThrow(/awaiting_license_review/);
    const outboundOn = { ...base, outboundEnabled: true } as unknown as CapabilityEntryInput;
    expect(() => validateCapabilityEntry(outboundOn)).toThrow(/outboundEnabled: false/);
  });
});

describe("Marketing skills registry", () => {
  it("registers the full observed skill inventory with mapped owners", () => {
    const ids = MARKETING_SKILL_REGISTRY.map((e) => e.id.replace(/^marketing-/, ""));
    for (const expected of [
      "product-marketing", "cro", "copywriting", "seo-audit", "ai-seo", "programmatic-seo",
      "aso", "ab-testing", "signup", "onboarding", "paywalls", "pricing", "offers", "launch",
      "prospecting", "sales-enablement", "lead-magnets", "referrals", "co-marketing",
      "community-marketing", "ads", "emails", "churn-prevention", "revops", "attribution",
      "analytics", "cold-email", "social", "video", "schema", "site-architecture",
    ]) {
      expect(ids).toContain(expected);
    }
    expect(new Set(ids).size).toBe(ids.length);
    const owners = new Set(MARKETING_SKILL_REGISTRY.map((e) => e.owner));
    for (const owner of ["HERMES", "APEX", "Creative Studio", "Social Planner", "NEXUS"]) {
      expect(owners.has(owner as never)).toBe(true);
    }
    for (const entry of MARKETING_SKILL_REGISTRY) {
      expect(entry.status).toBe("registry_only_not_installed");
      expect(entry.context.productMarketingContext).toBe(true);
      expect(entry.upstreamPinnedSha).toBe(MARKETING_SKILLS_UPSTREAM.pinnedSha);
    }
  });

  it("counts are derived from registry entries, never hardcoded", () => {
    const counts = growthRegistryCounts();
    expect(counts.marketingSkills).toBe(MARKETING_SKILL_REGISTRY.length);
    expect(counts.sapperConcepts).toBe(SAPPER_CAPABILITY_REGISTRY.length);
    expect(counts.sellbirdSurfaces).toBe(SELLBIRD_CAPABILITY_REGISTRY.length);
    expect(counts.total).toBe(GROWTH_CAPABILITY_REGISTRY.length);
    expect(counts.total).toBe(counts.marketingSkills + counts.sapperConcepts + counts.sellbirdSurfaces);
    expect(Object.values(counts.byOwner).reduce((a, b) => a + b, 0)).toBe(counts.total);
    expect(Object.values(counts.byCatalogueCategory).reduce((a, b) => a + b, 0)).toBe(counts.total);
  });

  it("reconciles requested catalogue categories against actual skills", () => {
    expect(CATALOGUE_RECONCILIATION.map((r) => r.catalogueCategory)).toEqual([
      "strategy-research",
      "copy-content-seo",
      "cro-experimentation",
      "prospecting-sales",
      "lifecycle-crm-analytics",
    ]);
    const registered = new Set(MARKETING_SKILL_REGISTRY.map((e) => e.id.replace(/^marketing-/, "")));
    for (const row of CATALOGUE_RECONCILIATION) {
      expect(row.requestedTopics.length).toBeGreaterThan(0);
      for (const skillId of row.actualSkillIds) {
        expect(registered.has(skillId)).toBe(true);
      }
    }
    const gaps = CATALOGUE_RECONCILIATION.flatMap((r) => r.gaps).join("\n");
    expect(gaps).toMatch(/segmentation/);
    expect(gaps).toMatch(/merged into cro/);
    expect(gaps).toMatch(/Checkout/);
    expect(gaps).toMatch(/CRM, lead scoring, and pipeline/);
  });
});

describe("capability entries and permission scopes", () => {
  it("every registry entry is versioned, scoped, and approval-gated", () => {
    for (const entry of GROWTH_CAPABILITY_REGISTRY) {
      expect(entry.version).toMatch(/^[0-9]+\.[0-9]+\.[0-9]+$/);
      expect(entry.description.length).toBeGreaterThan(10);
      expect(entry.triggers.length).toBeGreaterThan(0);
      expect(entry.inputSchema.required.length).toBeGreaterThan(0);
      expect(entry.outputSchema.required).toContain("approvalRequired");
      expect(entry.evalCriteria.length).toBeGreaterThan(0);
      expect(entry.approvals.draftOnlyByDefault).toBe(true);
      expect(entry.approvals.externalActionRequiresOwnerApproval).toBe(true);
      expect(entry.permissionScope.unrestrictedToolAuthority).toBe(false);
      expect(entry.permissionScope.secrets).toBe("none");
      expect(validateCapabilityEntry(entry)).toEqual({ ok: true });
    }
  });

  it("rejects a skill without a permission scope (negative)", () => {
    const base = capabilityEntry("marketing-copywriting");
    const { permissionScope: _dropped, ...withoutScope } = base;
    expect(() => validateCapabilityEntry(withoutScope)).toThrow(/no permission scope/);
    expect(() => validatePermissionScope(undefined, "marketing-copywriting")).toThrow(
      /never grant unrestricted tool authority/,
    );
  });

  it("rejects unrestricted, wildcard, secret-access, and ungated scopes (negative)", () => {
    const base = capabilityEntry("marketing-ads");
    const unrestricted = {
      ...base.permissionScope,
      unrestrictedToolAuthority: true,
    } as unknown as typeof base.permissionScope;
    expect(() => validatePermissionScope(unrestricted, base.id)).toThrow(/unrestrictedToolAuthority: false/);
    expect(() =>
      validatePermissionScope({ ...base.permissionScope, allowedTools: ["*"] }, base.id),
    ).toThrow(/wildcard/);
    expect(() =>
      validatePermissionScope({ ...base.permissionScope, allowedTools: ["shell"] }, base.id),
    ).toThrow(/wildcard|unrestricted/);
    const secretAccess = { ...base.permissionScope, secrets: "env" } as unknown as typeof base.permissionScope;
    expect(() => validatePermissionScope(secretAccess, base.id)).toThrow(/secrets/);
    expect(() =>
      validatePermissionScope(
        { ...base.permissionScope, level: "draft_only", externalSideEffects: "approval_required" },
        base.id,
      ),
    ).toThrow(/approval_gated_write/);
  });

  it("rejects tools outside the declared scope (negative)", () => {
    const base = capabilityEntry("marketing-seo-audit");
    expect(() => validateCapabilityEntry({ ...base, tools: [...base.tools, "publish-post"] })).toThrow(
      /not inside its permission scope/,
    );
  });
});

describe("controlled upstream updates", () => {
  const valid = {
    upstreamId: "marketingskills" as const,
    proposedSha: "a".repeat(40),
    reviewRecordId: "review-2026-12-20-g1",
    licenseRechecked: true,
    ownerApproved: true,
    autoDeploy: false,
  };

  it("accepts a reviewed, license-rechecked, owner-approved update", () => {
    expect(validateGrowthUpstreamUpdate(valid)).toEqual({
      accepted: true,
      upstreamId: "marketingskills",
      fromSha: MARKETING_SKILLS_UPSTREAM.pinnedSha,
      toSha: "a".repeat(40),
    });
  });

  it("rejects auto-deploy, missing review, missing license recheck, no owner (negative)", () => {
    expect(() => validateGrowthUpstreamUpdate({ ...valid, autoDeploy: true })).toThrow(/auto-deploy/);
    expect(() => validateGrowthUpstreamUpdate({ ...valid, reviewRecordId: "" })).toThrow(/recorded review/);
    expect(() => validateGrowthUpstreamUpdate({ ...valid, licenseRechecked: false })).toThrow(/license recheck/);
    expect(() => validateGrowthUpstreamUpdate({ ...valid, ownerApproved: false })).toThrow(/owner approval/);
    expect(() => validateGrowthUpstreamUpdate({ ...valid, proposedSha: "deadbeef" })).toThrow(/40-char/);
  });
});

describe("audit document", () => {
  it("contains SHAs, licenses, AGPL analysis, and verdicts", () => {
    for (const upstream of GROWTH_UPSTREAMS) {
      expect(doc).toContain(upstream.pinnedSha);
      expect(doc).toContain(upstream.repo);
    }
    expect(doc).toMatch(/MIT/);
    expect(doc).toMatch(/AGPL-3\.0-only/);
    expect(doc).toMatch(/AGPL analysis/);
    expect(doc).toMatch(/§13|section 13/);
    expect(doc).toMatch(/does \*\*not\*\* automatically\s+avoid AGPL/);
    expect(doc).toMatch(/awaiting_license_review/);
    expect(doc).toMatch(/SELLBIRD_OUTBOUND_ENABLED=false/);
    expect(doc).toMatch(/independently developed compatible/i);
    expect(doc).toMatch(/UNVERIFIED/);
  });

  it("lists every registered marketing skill id", () => {
    for (const entry of MARKETING_SKILL_REGISTRY) {
      expect(doc).toContain(entry.id.replace(/^marketing-/, ""));
    }
  });
});

describe("upstream parity audit registry (Layer 7, 2026-12-22)", () => {
  it("covers every blueprint §8 gap candidate with a disposition", () => {
    const counts = validateParityRegistry();
    expect(counts.total).toBe(16);
    expect(counts.pinned).toBe(14);
    expect(counts.unknown).toBe(2);
    expect(counts.adapterCandidates).toBe(3);
    expect(UPSTREAM_PARITY_AUDIT_DATE).toBe("2026-12-22");
    expect(UPSTREAM_PARITY_BASE).toBe("372f407");
  });

  it("pins identified upstreams to full SHAs with stated licenses", () => {
    for (const r of UPSTREAM_PARITY_REGISTRY) {
      if (r.disposition === "unknown_identity") continue;
      expect(r.pinnedSha).toMatch(/^[0-9a-f]{40}$/);
      expect(r.repo).toContain("/");
      expect(r.license).not.toBe("UNKNOWN");
      expect(parityDoc).toContain(r.pinnedSha!.slice(0, 12));
    }
    expect(parityRecord("nous-hermes-agent").license).toBe("MIT");
    expect(parityRecord("openjarvis").license).toBe("Apache-2.0");
    expect(parityRecord("openoutreach").license).toBe("Apache-2.0");
    expect(parityRecord("vercel-agent-skills").license).toBe("NOASSERTION");
    expect(parityRecord("open-higgsfield-wide-trace").disposition).toBe("reject");
  });

  it("keeps UNKNOWN identities unasserted (Skills Hub, UltraSales)", () => {
    for (const id of ["skills-hub", "ultrasales"]) {
      const r = parityRecord(id);
      expect(r.repo).toBeNull();
      expect(r.pinnedSha).toBeNull();
      expect(r.license).toBe("UNKNOWN");
      expect(r.inspected.length).toBeGreaterThan(0);
    }
    expect(parityDoc).toContain("UNKNOWN");
  });

  it("enables no adapter, outbound, or runtime adoption", () => {
    expect(UPSTREAM_PARITY_ADAPTERS_ENABLED).toBe(false);
    expect(UPSTREAM_PARITY_OUTBOUND_ENABLED).toBe(false);
    for (const r of UPSTREAM_PARITY_REGISTRY) {
      expect(r.gates.length).toBeGreaterThan(0);
      expect(r.ownerModule.length).toBeGreaterThan(0);
    }
    const adapters = UPSTREAM_PARITY_REGISTRY.filter(
      (r) => r.disposition === "adapter_candidate",
    ).map((r) => r.id);
    expect(adapters).toEqual(["agency-agents", "vercel-skills-cli", "agent-reach"]);
  });

  it("does not duplicate already-audited upstreams or signed decisions", () => {
    const repos = UPSTREAM_PARITY_REGISTRY.map((r) => r.repo ?? "");
    for (const already of ["altorank", "sellbird", "sapper", "reversebusiness", "aca", "marketingskills"]) {
      expect(repos.some((repo) => repo.toLowerCase().includes(already))).toBe(false);
    }
    expect(parityDoc).toContain("approved_independent");
    expect(parityDoc).toContain("NO-GO");
    expect(parityDoc).toContain("USD 0");
  });
});
