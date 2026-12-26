import { z } from "zod";

import { EmergencyControlRecordSchema, MemoryRecordSchema } from "./domain.js";

/**
 * BT-16: named success-response schemas for the 28 phone-app routes whose
 * replies were previously "handler-defined" (docs/phone-app/CONTRACT_GAPS.md).
 *
 * Every shape is read from the actual handler in apps/api/src/http/routes.ts
 * and the module type it returns — no invented fields. Where the module type
 * declares a plain string, the schema stays a plain string; enums and
 * literals appear only where the handler/type pins them. The few genuinely
 * open maps stay open, exactly as typed server-side: Hermes modelConfig
 * (Record<string, unknown>), venture pilot evidence
 * (Record<string, string | number | boolean>) and quant experiment params
 * (Record<string, number>).
 *
 * These mirror the mobile client's schemas (apps/mobile-expo/lib/tri/schemas.ts),
 * which use zod 4 looseObject; this package is zod 3, so plain z.object here.
 */
const o = z.object;
const str = z.string();
const num = z.number();
const bool = z.boolean();
const strs = z.array(str);

// GET /v1/apex/decisions — ApexDecisionEntry[] twice (apex/apex-executive-engine.ts).
const ApexDecisionEntrySchema = o({
  id: str,
  kind: z.enum(["info", "recommendation", "proposed", "authorized", "completed", "failed", "unverified"]),
  title: str,
  jobType: str.nullable(),
  score: num.nullable(),
  reason: str.nullable(),
  jobId: str.nullable(),
  assigneeAgentId: str.nullable(),
  dueAt: str.nullable(),
  createdAt: str,
});
export const ApexDecisionsResponseSchema = o({
  decisions: z.array(ApexDecisionEntrySchema),
  followUpsDue: z.array(ApexDecisionEntrySchema),
});
export type ApexDecisionsResponse = z.infer<typeof ApexDecisionsResponseSchema>;

// POST /v1/controls/emergency — { control } from emergency-controls.ts setControl().
export const EmergencyControlResponseSchema = o({ control: EmergencyControlRecordSchema });
export type EmergencyControlResponse = z.infer<typeof EmergencyControlResponseSchema>;

// GET /v1/agents/readiness — agent-runtime.ts readiness() + tool-gateway.ts
// listTools() + hermes-router.ts transportStatus(); modelGateway is
// model-gateway.ts readiness() verbatim (incl. catalogVerification).
export const AgentReadinessResponseSchema = o({
  readiness: o({
    status: z.enum(["ready", "blocked_not_configured"]),
    registeredTools: strs,
    modelGateway: o({
      configuredProviders: strs,
      verifiedModelCount: num,
      freeModelCount: num,
      status: z.enum(["ready", "blocked_not_configured"]),
      catalogVerification: z.array(
        o({
          provider: str,
          verification: z.enum([
            "discovery_intersected",
            "operator_catalog_only",
            "discovery_failed",
            "not_yet_verified",
          ]),
          kept: strs,
          dropped: strs,
          verifiedAt: str.nullable(),
        }),
      ),
      models: z.array(
        o({
          provider: str,
          modelId: str,
          tier: z.enum(["routine", "standard", "reasoning"]),
          maxCostCentsPerCall: num,
          verifiedFree: bool,
        }),
      ),
    }),
    agents: z.array(o({ agentId: str, allowedTools: strs, blockedTools: strs })),
  }),
  tools: z.array(
    o({ toolId: str, description: str, estimatedMaxCostCents: num, requiresApproval: bool, riskLevel: str }),
  ),
  hermesTransports: z.array(
    o({
      channel: z.enum(["email", "sms", "push", "webhook"]),
      configured: bool,
      verified: bool,
      verification: z.enum(["configured_not_live_verified", "unconfigured"]),
    }),
  ),
});
export type AgentReadinessResponse = z.infer<typeof AgentReadinessResponseSchema>;

// GET /v1/teams — SPECIALIST_TEAMS (agents/team-delegation.ts), six SpecialistTeamId keys.
export const TeamsResponseSchema = o({
  teams: o({
    research: strs,
    commercial: strs,
    creative: strs,
    engineering: strs,
    art: strs,
    product: strs,
  }),
});
export type TeamsResponse = z.infer<typeof TeamsResponseSchema>;

// GET /v1/nexus/heartbeats — WorkerHeartbeat[]; metadataJson stays the stored JSON string.
export const NexusHeartbeatsResponseSchema = o({
  heartbeats: z.array(
    o({
      workerId: str,
      workspaceId: str.nullable(),
      status: z.enum(["healthy", "degraded", "draining"]),
      lastSeenAt: str,
      metadataJson: str,
    }),
  ),
});
export type NexusHeartbeatsResponse = z.infer<typeof NexusHeartbeatsResponseSchema>;

// GET /v1/hermes/sessions — HermesSessionRecord[] (hermes/hermes-session-service.ts);
// modelConfig stays Record<string, unknown> as stored.
export const HermesSessionsResponseSchema = o({
  sessions: z.array(
    o({
      id: str,
      workspaceId: str,
      projectId: str.nullable(),
      missionId: str.nullable(),
      ownerUserId: str,
      agentRole: z.enum(["APEX", "TRINITY", "NEXUS", "SENTINEL", "FINANCE"]),
      hermesSessionRef: str,
      modelConfig: z.record(str, z.unknown()),
      status: z.enum(["active", "paused", "closed"]),
      createdAt: str,
      updatedAt: str,
    }),
  ),
});
export type HermesSessionsResponse = z.infer<typeof HermesSessionsResponseSchema>;

// GET /v1/agent-manager/providers/health — handler spreads each adapter
// healthCheck() ({ healthy, reason? }, providers/http-adapters.ts) beside configured.
const ProviderHealthSchema = o({ configured: bool, healthy: bool, reason: str.optional() });
export const ProvidersHealthResponseSchema = o({
  providers: o({ omniroute: ProviderHealthSchema, neokens: ProviderHealthSchema }),
});
export type ProvidersHealthResponse = z.infer<typeof ProvidersHealthResponseSchema>;

// GET /v1/memory/conflicts + POST /v1/memory/explain — memory-service.ts
// detectKnowledgeConflicts() / explainKnowledge() return types verbatim.
const MemoryConflictSchema = o({
  recordAId: str,
  recordBId: str,
  reason: str,
  sharedTerms: strs,
});
export const MemoryConflictsResponseSchema = o({ conflicts: z.array(MemoryConflictSchema) });
export type MemoryConflictsResponse = z.infer<typeof MemoryConflictsResponseSchema>;

export const MemoryExplainResponseSchema = o({
  explanation: o({
    query: str,
    explanationSummary: str,
    matchedRecords: z.array(
      o({
        id: str,
        content: str,
        category: str,
        epistemicType: str,
        provenance: str,
        confidence: num,
        verifiedAt: str,
        relevanceScore: num,
      }),
    ),
    activeConflicts: z.array(MemoryConflictSchema),
  }),
});
export type MemoryExplainResponse = z.infer<typeof MemoryExplainResponseSchema>;

// POST /v1/memory/correct — memory-service.ts correctMemory(); correctedRecord
// is the contracts MemoryRecordSchema.
export const MemoryCorrectionResponseSchema = o({
  correction: o({
    supersededMemoryId: str,
    correctedRecord: MemoryRecordSchema,
    correctionScope: z.enum(["temporary_task", "reusable_preference", "project_rule", "permanent_memory"]),
  }),
});
export type MemoryCorrectionResponse = z.infer<typeof MemoryCorrectionResponseSchema>;

// POST /v1/memory/forget — memory-service.ts forgetMemory(); archived is always true.
export const MemoryForgottenResponseSchema = o({
  forgotten: o({ forgottenMemoryId: str, archived: z.literal(true) }),
});
export type MemoryForgottenResponse = z.infer<typeof MemoryForgottenResponseSchema>;

// GET /v1/intelligence/goals — PersistentGoal[] (intelligence/goal-and-autonomy-engine.ts).
export const IntelligenceGoalsResponseSchema = o({
  goals: z.array(
    o({
      id: str,
      workspaceId: str,
      businessObjective: str,
      targetOutcome: str,
      currentBaseline: str,
      successMetric: str,
      priority: z.enum(["low", "medium", "high", "critical"]),
      autonomyLevel: z.enum([
        "L0_OBSERVE",
        "L1_PREPARE",
        "L2_EXECUTE_INTERNAL",
        "L3_DELEGATED_EXTERNAL",
        "L4_CONTINUOUS_MANAGED",
      ]),
      dependencies: strs,
      status: z.enum(["active", "completed", "blocked", "paused"]),
      progressPct: num,
      supportingEvidence: strs,
      nextAction: str,
      createdAt: str,
      updatedAt: str,
    }),
  ),
});
export type IntelligenceGoalsResponse = z.infer<typeof IntelligenceGoalsResponseSchema>;

// GET /v1/wealth/ideas + POST /v1/wealth/ideas — IdeaInboxRecord
// (wealth/wealth-expansion-service.ts); capture answers { idea, duplicateDetected }.
const IdeaInboxRecordSchema = o({
  id: str,
  workspaceId: str,
  title: str,
  normalizedTitle: str,
  description: str,
  businessArea: str,
  sourceChannel: z.enum(["tri_voice", "tri_text", "hq_console", "apex_discovery", "external_signal"]),
  priority: z.enum(["low", "normal", "high", "critical"]),
  triageStatus: z.enum(["captured", "execute_now", "research", "attach_to_project", "defer", "archive"]),
  attachedProjectId: str.nullable(),
  duplicateOfId: str.nullable(),
  createdBy: str,
  createdAt: str,
  updatedAt: str,
});
export const WealthIdeasResponseSchema = o({ ideas: z.array(IdeaInboxRecordSchema) });
export type WealthIdeasResponse = z.infer<typeof WealthIdeasResponseSchema>;

export const WealthIdeaCreatedResponseSchema = o({
  idea: IdeaInboxRecordSchema,
  duplicateDetected: bool,
});
export type WealthIdeaCreatedResponse = z.infer<typeof WealthIdeaCreatedResponseSchema>;

// POST /v1/search/global — unified-commercial-os.ts globalSearch(); row fields
// keep their snake_case names, as sent.
export const GlobalSearchResponseSchema = o({
  results: o({
    workspaceId: str,
    query: str,
    customers: z.array(o({ id: str, full_name: str, normalized_email: str, journey_state: str })),
    prospects: z.array(o({ id: str, business_name: str, canonical_domain: str, stage: str })),
    funnels: z.array(o({ id: str, name: str, offer_code: str, published: bool })),
    goals: z.array(o({ id: str, business_objective: str, status: str })),
    totalMatches: num,
  }),
});
export type GlobalSearchResponse = z.infer<typeof GlobalSearchResponseSchema>;

// GET /v1/ventures/status — handler literals + venturesRegistryCounts(): all
// six areas pinned from their count functions (ventures/discovery.ts, seo.ts,
// acquisition.ts, finance-ops.ts, license-decisions.ts, commissioning.ts).
export const VenturesStatusResponseSchema = o({
  capability: z.literal("TRINITY VENTURES"),
  outboundEnabled: z.literal(false),
  externalPublicationEnabled: z.literal(false),
  dailySpendBudgetUsd: num,
  verifiedRevenueUsd: num,
  authoritativeCrm: z.literal("ghl"),
  productionStatus: z.literal("NO-GO"),
  registryCounts: o({
    discovery: o({
      version: str,
      upstreams: num,
      mitUpstreams: num,
      awaitingLicenseReview: num,
      acaSkills: num,
      dissectionSections: num,
      criteria: num,
      totalWeight: num,
      gates: num,
      lifecycleStates: num,
      humanApprovalStates: num,
      collectionMaxPages: num,
      ipMinConsecutiveWords: num,
    }),
    seo: o({
      cmsAdapters: num,
      cmsDisabledExperimental: num,
      cmsExportFallbacks: num,
      cmsLivePublishingEnabled: num,
      readinessChecks: num,
      searchDataProviders: num,
      searchIntents: num,
      publishingStates: num,
      altoRankAdapterEnabled: z.literal(0),
      aiVisibilityActivated: z.literal(0),
    }),
    acquisition: o({
      acaSkills: num,
      acaTracks: o({
        strategy: num,
        audience: num,
        outreach: num,
        deliverability: num,
        content: num,
        operations: num,
      }),
      acaSiteCommandsListed: num,
      acaAbsentCommands: num,
      providers: num,
      authoritativeCrm: z.literal("ghl"),
      funnelStages: num,
      replyClasses: num,
      outboundEnabled: z.literal(false),
      acaAdapterStatus: z.literal("disabled"),
      sellbirdLicenseReview: z.literal("awaiting_license_review"),
      sellbirdOutboundEnabled: z.literal(false),
      regimeExample: z.enum(["CAN_SPAM", "GDPR_EPRIVACY", "UK_GDPR_PECR", "CASL", "STRICTEST_DEFAULT"]),
    }),
    financeOps: o({
      services: num,
      brands: num,
      categories: num,
      upstreamPoweredServices: num,
      attributionChannels: num,
      nonActualLedgerKinds: num,
      roleDescriptors: num,
      sentinelChecklistItems: num,
      sentinelMandatoryItems: num,
      scheduledIntelligence: num,
      envVars: num,
      emergencyScopes: num,
    }),
    licenseDecisions: o({
      upstreams: num,
      awaitingReview: num,
      signedDecisions: num,
      permissiveRecorded: num,
    }),
    commissioning: o({ providers: num, outboundEnabledProviders: num, defaultSpendCapUsd: num }),
  }),
  honesty: str,
});
export type VenturesStatusResponse = z.infer<typeof VenturesStatusResponseSchema>;

// GET /v1/ventures/pilots — VenturePilotResult[] (ventures/pilots.ts) verbatim;
// evidence values stay string | number | boolean per pilot.
export const VenturesPilotsResponseSchema = o({
  pilots: z.array(
    o({
      id: z.enum(["A", "B", "C", "D", "E", "F"]),
      name: str,
      classification: z.literal("sandbox_verified"),
      passed: bool,
      steps: z.array(
        o({
          id: str,
          description: str,
          status: z.enum(["completed", "blocked_expected"]),
          evidence: str,
        }),
      ),
      evidence: z.record(str, z.union([str, num, bool])),
      externalSideEffects: o({
        publication: z.literal(false),
        outbound: z.literal(false),
        spendUsd: z.literal(0),
        networkCalls: z.literal(0),
        externalWrites: z.literal(0),
      }),
      limitations: strs,
    }),
  ),
  honesty: str,
});
export type VenturesPilotsResponse = z.infer<typeof VenturesPilotsResponseSchema>;

// GET /v1/revenue/offers — CommercialOfferRecord[] (revenue/revenue-engine.ts).
export const RevenueOffersResponseSchema = o({
  offers: z.array(
    o({
      id: str,
      workspaceId: str,
      offerCode: str,
      name: str,
      category: z.enum(["high_ticket_service", "digital_product", "subscription", "custom_automation"]),
      activePriceCents: num,
      estimatedMarginBps: num,
      turnaroundDays: num,
      deliverables: strs,
      active: bool,
    }),
  ),
});
export type RevenueOffersResponse = z.infer<typeof RevenueOffersResponseSchema>;

// GET /v1/revenue/opportunities — OpportunityRecord[] (revenue/revenue-engine.ts).
export const RevenueOpportunitiesResponseSchema = o({
  opportunities: z.array(
    o({
      id: str,
      workspaceId: str,
      title: str,
      category: str,
      estimatedRevenueCents: num,
      expectedMarginBps: num,
      startupCostCents: num,
      timeToFirstSaleDays: num,
      riskScore: num,
      complianceVerified: bool,
      expectedValueScore: num,
      evidenceSummary: str,
      status: z.enum(["evaluated", "experimenting", "approved", "rejected"]),
    }),
  ),
});
export type RevenueOpportunitiesResponse = z.infer<typeof RevenueOpportunitiesResponseSchema>;

// GET /v1/revenue/kdp/projects — BookProject[] + KDP_PIPELINE_STAGES
// (revenue-engine/kdp.ts) verbatim; nested results nullable until recorded.
const KdpStageSchema = z.enum([
  "opportunity",
  "research",
  "brief",
  "rights",
  "outline",
  "assets",
  "editorial",
  "layout",
  "preflight",
  "financial",
  "approval",
  "package",
  "confirmation",
  "monitoring",
]);
const KdpBookSpecsSchema = o({
  trimWidthIn: num,
  trimHeightIn: num,
  ink: z.enum(["black_white", "standard_color", "premium_color"]),
  paper: z.enum(["white", "cream", "color"]),
  illustrationCount: num,
  singleSided: bool,
  bleed: bool,
  pageCount: num,
});
const KdpPreflightSchema = o({
  pageCount: num,
  trimWidthIn: num,
  trimHeightIn: num,
  bleedIn: num,
  interiorPageWidthIn: num,
  interiorPageHeightIn: num,
  gutterMarginIn: num,
  outsideMarginMinIn: num,
  topBottomMarginMinIn: num,
  spineWidthIn: num,
  spineTextAllowed: bool,
  coverWidthIn: num,
  coverHeightIn: num,
  warnings: strs,
  errors: strs,
  passed: bool,
});
const KdpRoyaltyQuoteSchema = o({
  scheduleVersion: str,
  marketplace: str,
  currency: str,
  format: z.enum(["paperback", "hardcover", "ebook"]),
  listPriceMinor: num,
  royaltyRateBps: num,
  grossRoyaltyMinor: num,
  printingCostMinor: num,
  royaltyPerUnitMinor: num,
  trimClass: z.enum(["regular", "large"]).nullable(),
  warnings: strs,
});
export const KdpProjectsResponseSchema = o({
  projects: z.array(
    o({
      id: str,
      workspaceId: str,
      businessId: str,
      category: z.enum([
        "adult_coloring",
        "bold_easy_coloring",
        "educational_coloring",
        "childrens_activity",
        "puzzle",
        "planner_journal",
        "workbook",
        "nonfiction_guide",
        "fiction",
        "other",
      ]),
      workingTitle: str,
      subtitle: str,
      authorName: str,
      language: str,
      specs: KdpBookSpecsSchema,
      stage: KdpStageSchema,
      stageHistory: z.array(
        o({
          stage: KdpStageSchema,
          enteredAt: str,
          completedAt: str.nullable(),
          evidenceRef: str.nullable(),
          actor: str,
        }),
      ),
      aiDeclaration: o({
        text: z.enum(["none", "ai_generated", "ai_edited"]),
        images: z.enum(["none", "ai_generated", "ai_edited"]),
        translations: z.enum(["none", "ai_generated", "ai_edited"]),
        tools: strs,
      }).nullable(),
      rightsScreen: o({
        passed: bool,
        hits: z.array(o({ term: str, field: str })),
        screenedFields: strs,
      }).nullable(),
      preflight: KdpPreflightSchema.nullable(),
      royaltyQuote: KdpRoyaltyQuoteSchema.nullable(),
      listPriceMinor: num.nullable(),
      currency: str,
      keywords: strs,
      bisacCategories: strs,
      description: str,
      asin: str.nullable(),
      publishedAt: str.nullable(),
      isSample: bool,
      createdAt: str,
      updatedAt: str,
    }),
  ),
  stages: z.array(KdpStageSchema),
});
export type KdpProjectsResponse = z.infer<typeof KdpProjectsResponseSchema>;

// GET /v1/revenue/products — DigitalProduct[] + Bundle[]
// (revenue-engine/digital-products.ts, ip-assets.ts LicenseTier) verbatim.
const ProductStatusSchema = z.enum(["draft", "publish_ready", "archived"]);
const DigitalFormatSchema = z.enum([
  "pdf",
  "epub",
  "png",
  "jpeg",
  "svg",
  "zip",
  "xlsx",
  "docx",
  "pptx",
  "notion_template",
  "canva_template",
  "figma_file",
  "framer_template",
  "json",
  "mp4",
  "mp3",
]);
const LicenseTierIdSchema = z.enum(["personal", "commercial", "extended_commercial", "exclusive"]);
export const RevenueProductsResponseSchema = o({
  products: z.array(
    o({
      id: str,
      workspaceId: str,
      businessId: str,
      name: str,
      description: str,
      status: ProductStatusSchema,
      basePriceMinor: num,
      currency: str,
      licenseTiers: z.array(
        o({
          id: LicenseTierIdSchema,
          priceMinor: num,
          currency: str,
          maxEndProducts: num.nullable(),
          resaleOfSourceAllowed: bool,
          attributionRequired: bool,
        }),
      ),
      variants: z.array(
        o({
          id: str,
          name: str,
          priceMinor: num,
          currency: str,
          fileIds: strs,
          licenseTierId: LicenseTierIdSchema,
        }),
      ),
      files: z.array(
        o({
          id: str,
          filename: str,
          format: DigitalFormatSchema,
          sha256: str,
          byteSize: num,
          role: z.enum(["deliverable", "preview", "license_doc", "instructions"]),
          isPreview: bool,
          watermarked: bool,
        }),
      ),
      versions: z.array(o({ version: str, changelog: str, releasedAt: str, fileIds: strs })),
      ipAssetIds: strs,
      claims: o({
        pageCount: num.optional(),
        itemCount: num.optional(),
        formats: z.array(DigitalFormatSchema).optional(),
      }),
      verifiedActuals: o({ pageCount: num.optional(), itemCount: num.optional() }),
      isSample: bool,
      createdAt: str,
      updatedAt: str,
    }),
  ),
  bundles: z.array(
    o({
      id: str,
      workspaceId: str,
      businessId: str,
      name: str,
      componentProductIds: strs,
      priceMinor: num,
      currency: str,
      componentsTotalMinor: num,
      discountMinor: num,
      discountBps: num,
      status: ProductStatusSchema,
      isSample: bool,
      createdAt: str,
    }),
  ),
});
export type RevenueProductsResponse = z.infer<typeof RevenueProductsResponseSchema>;

// GET /v1/quant/orders — OrderIntent[] + mode (quant/orders.ts, risk.ts, types.ts).
const QuantModeSchema = z.enum(["research", "backtest", "paper", "shadow", "restricted_live"]);
export const QuantOrdersResponseSchema = o({
  orders: z.array(
    o({
      id: str,
      idempotencyKey: str,
      draft: o({
        symbol: str,
        side: z.enum(["buy", "sell"]),
        quantity: num,
        assetClass: z.enum([
          "equity",
          "etf",
          "bond_etf",
          "commodity_etf",
          "fx_spot",
          "crypto_spot",
          "option",
          "future",
          "derivative",
          "leveraged_etf",
        ]),
        sector: str.optional(),
        strategyId: str,
        accountId: str,
        mode: QuantModeSchema,
        referencePrice: num,
        usesMargin: bool.optional(),
        leverageMultiple: num.optional(),
      }),
      state: z.enum([
        "draft",
        "risk_approved",
        "risk_rejected",
        "submitted",
        "partially_filled",
        "filled",
        "cancelled",
        "rejected",
        "expired",
      ]),
      filledQuantity: num,
      averageFillPrice: num,
      riskRejections: strs,
      createdAt: str,
      updatedAt: str,
      brokerOrderId: str.optional(),
      simulated: bool,
    }),
  ),
  mode: QuantModeSchema,
});
export type QuantOrdersResponse = z.infer<typeof QuantOrdersResponseSchema>;

// GET /v1/quant/experiments — ExperimentRecord[] + champion (quant/experiments.ts);
// params stay Record<string, number> per strategy.
const QuantExperimentSchema = o({
  id: str,
  strategyId: str,
  strategyVersion: str,
  codeVersion: str,
  datasetFingerprint: str,
  datasetDescription: str,
  params: z.record(str, num),
  seed: num,
  assumptions: strs,
  inSampleSharpe: num,
  outOfSampleSharpe: num,
  totalReturn: num,
  maxDrawdown: num,
  createdAt: str,
  certified: bool,
  certifiedBy: str.optional(),
});
export const QuantExperimentsResponseSchema = o({
  experiments: z.array(QuantExperimentSchema),
  champion: QuantExperimentSchema.nullable(),
});
export type QuantExperimentsResponse = z.infer<typeof QuantExperimentsResponseSchema>;

// POST /v1/quant/emergency/:action — pause/kill answer { halt, halts } (kill
// adds note); resume answers { resumed, halts } (quant/emergency.ts).
const QuantHaltRecordSchema = o({
  scope: z.enum(["global", "account", "strategy"]),
  scopeId: str,
  level: z.enum(["paused", "killed"]),
  reason: str,
  setBy: str,
  setAt: str,
});
export const QuantEmergencyResponseSchema = z.union([
  o({ halt: QuantHaltRecordSchema, halts: z.array(QuantHaltRecordSchema), note: str.optional() }),
  o({ resumed: bool, halts: z.array(QuantHaltRecordSchema) }),
]);
export type QuantEmergencyResponse = z.infer<typeof QuantEmergencyResponseSchema>;

// GET /v1/acquisition/prospects — listProspects() rows
// (revenue/acquisition-factory.ts); only qualificationTier is an enum there,
// contactChannel and stage are declared string.
export const AcquisitionProspectsResponseSchema = o({
  prospects: z.array(
    o({
      id: str,
      businessName: str,
      canonicalDomain: str,
      country: str,
      marketCategory: str,
      contactChannel: str.nullable(),
      sourceProvenance: str,
      qualificationScore: num,
      qualificationTier: z.enum(["A", "B", "C", "DISQUALIFIED"]),
      suppressed: bool,
      stage: str,
      updatedAt: str,
    }),
  ),
});
export type AcquisitionProspectsResponse = z.infer<typeof AcquisitionProspectsResponseSchema>;

// GET /v1/youtube/plans — YouTubeProductionPlan[] (youtube/youtube-business-engine.ts).
export const YoutubePlansResponseSchema = o({
  plans: z.array(
    o({
      id: str,
      workspaceId: str,
      channelHandle: str,
      format: z.enum(["educational_faceless", "original_ranking_editorial", "product_showcase"]),
      topic: str,
      stage: z.enum([
        "market_research",
        "channel_strategy",
        "topic_qualification",
        "rights_validation",
        "script",
        "storyboard",
        "media_generation",
        "voice",
        "editing",
        "thumbnail",
        "sentinel_verification",
        "scheduling",
        "publication_confirmed",
        "analytics",
        "learning",
      ]),
      rightsValidated: bool,
      licenseType: z.enum(["original_trinity", "licensed_stock", "public_domain", "unauthorized_viral_clip"]),
      rankingItems: z.array(o({ rank: num, title: str, commentaryHook: str })),
      revenueStatus: z.literal("forecast_only_unverified"),
      verifiedAdRevenueCents: z.literal(0),
      createdAt: str,
    }),
  ),
});
export type YoutubePlansResponse = z.infer<typeof YoutubePlansResponseSchema>;

// POST /v1/skill-factory/auto-build — skill-factory.ts autoBuildSkillFromRequest();
// generatedSkillMarkdown only on a fresh build.
export const SkillAutoBuildResponseSchema = o({
  built: o({
    reusedExistingSkillId: str.nullable(),
    procedureId: str.nullable(),
    skillId: str,
    version: str,
    lifecycleState: z.enum([
      "DISCOVERED",
      "DRAFT",
      "SPECIFIED",
      "IMPLEMENTED",
      "TESTING",
      "REVIEW_REQUIRED",
      "CERTIFIED",
      "ACTIVE",
      "PAUSED",
      "DEPRECATED",
      "REJECTED",
      "FAILED_CERTIFICATION",
      "ARCHIVED",
      "REVOKED",
    ]),
    requiresOwnerActivation: z.literal(true),
    generatedSkillMarkdown: str.optional(),
  }),
});
export type SkillAutoBuildResponse = z.infer<typeof SkillAutoBuildResponseSchema>;

// POST /v1/skill-factory/emergency/pause — skill-factory.ts emergencyPause()
// return type verbatim (scope is declared string there).
export const SkillsEmergencyPausedResponseSchema = o({
  paused: o({ pausedCount: num, scope: str, workspaceId: str }),
});
export type SkillsEmergencyPausedResponse = z.infer<typeof SkillsEmergencyPausedResponseSchema>;

/** Workspace calendar is an internal schedule view, not a fresh provider query. */
export const SocialPublicationCalendarSchema = z.object({
  source: z.literal("stored_publication_state"),
  limit: z.literal(100),
  items: z.array(z.object({
    id: str, campaignId: str, channel: str, caption: str, accountRef: str,
    scheduledFor: str, timezone: str, status: str, externalPostId: str.nullable(),
    readback: z.discriminatedUnion("state", [
      z.object({ state: z.literal("unverified"), verifiedAt: z.null(), scope: z.null() }),
      z.object({ state: z.literal("verified_published"), verifiedAt: str,
        scope: z.literal("provider_status_account_caption_schedule") }),
    ]),
    mediaVerified: z.literal(false), analyticsVerified: z.literal(false),
  })).max(100),
});
export type SocialPublicationCalendar = z.infer<typeof SocialPublicationCalendarSchema>;

/** Scoped response subset from the canonical approvals endpoint. */
export const SocialPublicationApprovalSchema = z.object({
  id: z.string().min(1), workspaceId: z.string().min(1),
  actionType: z.literal("job:social.publishing"), targetId: z.string().min(1),
  summary: z.string().min(1), estimatedCostCents: z.literal(0),
  status: z.enum(["pending", "approved"]), payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.string().min(1), consumedAt: z.null(),
});
export type SocialPublicationApproval = z.infer<typeof SocialPublicationApprovalSchema>;
