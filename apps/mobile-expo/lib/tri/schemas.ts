import { z } from "zod";

/**
 * Response contracts, written from the TRIAPP source (apps/api/src/http/routes.ts and the module types) and
 * checked against a sandbox instance of that API. Objects are loose: extra server fields pass through, missing
 * required ones fail closed as a schema error.
 */
const o = z.looseObject;
const str = z.string();
const num = z.number();
const bool = z.boolean();

export const HealthLive = o({ status: str, service: str, version: str });
export const HealthReady = o({ status: str, checks: o({ database: o({ status: str, engine: str }) }).optional() });

export const LoginResponse = o({ token: str.min(1), tokenType: str, expiresInSeconds: num, userId: str.min(1) });
export const SessionResponse = o({ userId: str, issuedAt: num, expiresAt: num, expiresInSeconds: num });
export const LogoutResponse = o({ loggedOut: bool, revokedPushTokens: num.optional() });

export const Workspace = o({ id: str, slug: str, name: str });
export const WorkspaceList = o({ workspaces: z.array(o({ workspace: Workspace, role: str })) });

export const WorkspaceCreated = o({ workspace: Workspace });

export const JarvisResult = o({
  intent: str, language: z.enum(["es", "en"]), workspaceId: str, executedDeterministically: bool, summary: str,
  data: z.record(str, z.unknown()).optional(),
  // Phone slice (BT-05/BT-06): mission/thread the command touched, and where progress
  // can be read. spokenReply stays "not_streamed_turn_based_voice" until streaming exists.
  missionId: str.nullable().optional(), threadId: str.nullable().optional(),
  stream: o({ path: str, workspaceId: str, spokenReply: str }).optional(),
});
export const JarvisResponse = o({ result: JarvisResult });

export const VoiceSession = o({
  sessionId: str, workspaceId: str, language: z.enum(["es", "en"]),
  audioState: z.enum(["idle", "speaking", "interrupted"]),
  operationState: z.enum(["idle", "running", "completed", "cancelled"]),
  activeOperationId: str.nullable(), turnCount: num,
});
export const VoiceSessionResponse = o({ session: VoiceSession });
export const VoiceUtteranceResponse = o({ session: VoiceSession, commandResult: JarvisResult });
export const VoiceNegotiation = o({
  negotiation: o({ selectedMode: z.enum(["full_duplex_voice", "push_to_talk", "text_only"]), degraded: bool, degradationReason: str.nullable() }),
});

export const Briefing = o({
  briefingType: str, language: z.enum(["es", "en"]), executiveSummary: str,
  generatedAt: str.optional(), narrativeSource: str.optional(),
  priorities: z.array(o({ rank: num, kind: str, title: str, rationale: str })).optional(),
  alerts: z.array(o({ severity: str, kind: str, message: str })).optional(),
  proposedMissions: z.array(z.unknown()).optional(),
  verifiedFinancials: o({ collectedRevenueCents: num, netProfitCents: num, estimatedAiSpendCents: num }),
  commercialPipeline: o({ activeOffers: num, topOpportunityTitle: str.nullable(), qualifiedLeadsCount: num }),
  governanceAndIntegrity: o({ pendingApprovals: num, releaseGateApproved: bool, externallyBlockedJourneys: num }),
});
export const BriefingResponse = o({ briefing: Briefing });

export const Approval = o({
  id: str, workspaceId: str, requestedBy: str, actionType: str, targetId: str, summary: str,
  estimatedCostCents: num, status: z.enum(["pending", "approved", "rejected", "expired"]),
  decidedBy: str.nullable(), decisionReason: str.nullable(), createdAt: str, decidedAt: str.nullable(),
  payloadHash: str.nullable().optional(), expiresAt: str.nullable().optional(), consumedAt: str.nullable().optional(),
  // BT-19: business the request belongs to; null on approvals recorded before the field existed.
  businessId: str.nullable().optional(),
});
export const ApprovalList = o({ approvals: z.array(Approval) });
export const ApprovalResponse = o({ approval: Approval });

export const Agent = o({
  agentId: str, name: str, mission: str, responsibility: str.optional(),
  toolAllowlist: z.array(str).optional(), maxAutonomyLevel: num, maxCostCentsPerRun: num, maxTurns: num.optional(),
});
export const AgentList = o({ agents: z.array(Agent), totalRegistered: num });
// BT-16 pinned: agent-runtime.ts readiness() + tool-gateway.ts listTools() + hermes-router.ts transportStatus();
// modelGateway is model-gateway.ts readiness() verbatim (incl. catalogVerification).
export const AgentReadiness = o({
  readiness: o({
    status: z.enum(["ready", "blocked_not_configured"]), registeredTools: z.array(str),
    modelGateway: o({
      configuredProviders: z.array(str), verifiedModelCount: num, freeModelCount: num,
      status: z.enum(["ready", "blocked_not_configured"]),
      catalogVerification: z.array(o({
        provider: str,
        verification: z.enum(["discovery_intersected", "operator_catalog_only", "discovery_failed", "not_yet_verified"]),
        kept: z.array(str), dropped: z.array(str), verifiedAt: str.nullable(),
      })),
      models: z.array(o({
        provider: str, modelId: str, tier: z.enum(["routine", "standard", "reasoning"]),
        maxCostCentsPerCall: num, verifiedFree: bool,
      })),
    }),
    agents: z.array(o({ agentId: str, allowedTools: z.array(str), blockedTools: z.array(str) })),
  }),
  tools: z.array(o({ toolId: str, description: str, estimatedMaxCostCents: num, requiresApproval: bool, riskLevel: str })),
  hermesTransports: z.array(o({
    channel: z.enum(["email", "sms", "push", "webhook"]), configured: bool, verified: bool,
    verification: z.enum(["configured_not_live_verified", "unconfigured"]),
  })),
});
// WorkerHeartbeatSchema (packages/contracts): metadataJson stays the stored JSON string, as sent.
export const Heartbeats = o({
  heartbeats: z.array(o({
    workerId: str, workspaceId: str.nullable(), status: z.enum(["healthy", "degraded", "draining"]),
    lastSeenAt: str, metadataJson: str,
  })),
});
// SPECIALIST_TEAMS (agents/team-delegation.ts): exactly the six SpecialistTeamId keys.
// Record-with-enum-keys (here, ProvidersHealth, VenturesStatus.registryCounts) keeps
// Object.entries() typed in the screens; a looseObject's index signature makes it unknown.
export const Teams = o({
  teams: z.record(
    z.enum(["research", "commercial", "creative", "engineering", "art", "product"]),
    z.array(str),
  ),
});

export const Integration = o({ id: str, configured: bool, healthState: str, detail: str });
export const IntegrationsHealth = o({
  integrations: z.array(Integration),
  summary: o({ configuredCount: num, totalCount: num, prepaidOnly: bool.optional(), maxDailyBudgetCents: num.optional() }).optional(),
});

export const IntegrityDashboard = o({
  dashboard: o({
    releaseGate: o({
      approvedForProduction: bool, evaluatedAt: str, blockingReasons: z.array(str),
      checks: z.array(o({ gateId: str, name: str, passed: bool, detail: str })),
    }),
    journeySummary: o({
      total: num, sandboxVerified: num, liveVerified: num, physicalDeviceVerified: num.optional(),
      externallyBlocked: num, failed: num, unverified: num,
    }),
    recentEvidenceCount: num, openRepairIncidents: num,
    latestProbes: z.array(o({ component: str, healthState: str, latencyMs: num, checkedAt: str })),
  }),
});
export const PlatformCapabilities = o({
  capabilities: z.array(o({ capabilityId: str, domain: str, lifecycle: str, evidenceBasis: str, blocker: str.nullable() })),
});

export const ModelReadiness = o({
  readiness: o({
    configuredProviders: z.array(str), verifiedModelCount: num, freeModelCount: num, status: str,
    models: z.array(o({ provider: str, modelId: str, tier: str, maxCostCentsPerCall: num, verifiedFree: bool })),
  }),
});
export const RoutingDashboard = o({
  dashboard: o({ totalDecisions: num, cacheHits: num, freeModelCalls: num, paidModelCalls: num, totalEstimatedCostCents: num, cacheHitRate: num }),
});
// Handler spreads each adapter healthCheck() ({ healthy, reason? }, providers/http-adapters.ts) beside configured.
const ProviderHealth = o({ configured: bool, healthy: bool, reason: str.optional() });
export const ProvidersHealth = o({ providers: z.record(z.enum(["omniroute", "neokens"]), ProviderHealth) });

export const ProfitLoss = o({
  grossSalesCents: num, collectedRevenueCents: num, settledCashCents: num, refundsCents: num, chargebacksCents: num,
  paymentFeesCents: num, providerCostsCents: num, operatingExpensesCents: num, netProfitCents: num,
});
export const PnlResponse = o({ summary: ProfitLoss });

export const MemoryRecord = o({
  id: str, category: str, epistemicType: str, provenance: str, confidence: num, sensitivity: str, content: str, createdAt: str,
});
export const MemoryList = o({ records: z.array(MemoryRecord) });
// memory-service.ts detectKnowledgeConflicts() / explainKnowledge() return types verbatim.
const MemoryConflict = o({ recordAId: str, recordBId: str, reason: str, sharedTerms: z.array(str) });
export const MemoryConflicts = o({ conflicts: z.array(MemoryConflict) });
export const MemoryExplain = o({
  explanation: o({
    query: str, explanationSummary: str,
    matchedRecords: z.array(o({
      id: str, content: str, category: str, epistemicType: str, provenance: str,
      confidence: num, verifiedAt: str, relevanceScore: num,
    })),
    activeConflicts: z.array(MemoryConflict),
  }),
});

export const Inbox = o({
  conversations: z.array(o({
    id: str, customerId: str, channel: str, latestMessage: str, intent: str, urgency: str,
    assignedAgentId: str.nullable(), unread: bool,
  })),
});
// unified-commercial-os.ts globalSearch(): row fields keep their snake_case names, as sent.
export const SearchResults = o({
  results: o({
    workspaceId: str, query: str,
    customers: z.array(o({ id: str, full_name: str, normalized_email: str, journey_state: str })),
    prospects: z.array(o({ id: str, business_name: str, canonical_domain: str, stage: str })),
    funnels: z.array(o({ id: str, name: str, offer_code: str, published: bool })),
    goals: z.array(o({ id: str, business_objective: str, status: str })),
    totalMatches: num,
  }),
});

export const RevenueOverview = o({
  verifiedRevenueCents: num, verifiedProfitLoss: ProfitLoss.optional(),
  businesses: z.array(o({ id: str, name: str, typeId: str, status: str, automationMode: str })),
  outstandingRoyalties: z.array(o({ currency: str, outstandingMinor: num })),
  marketplaces: z.array(o({
    definition: o({ id: str, displayName: str, setupInstructions: str.optional() }),
    connection: o({ state: str }).nullable(),
  })),
  pendingApprovals: z.array(o({ id: str, actionType: str, summary: str, status: str })),
  honesty: str,
});
// Shapes below are read from the TRIAPP handlers and their types (revenue-engine/business-registry.ts,
// portfolio-finance.ts, ventures/pilots.ts), not from the route manifest, which carries no reply formats.
export const BusinessEntity = o({
  id: str, workspaceId: str, typeId: str, priority: str, brandId: str, name: str, slug: str, status: str, automationMode: str,
  budget: o({ dailySpendCapMinor: num, monthlySpendCapMinor: num, currency: str, prepaidOnly: z.literal(true) }),
  notes: str, createdAt: str, updatedAt: str, statusReason: str.nullable(),
});
export const BusinessDetail = o({ business: BusinessEntity });
const FinanceGroupTotals = o({
  groupKey: str, currency: str, grossSalesMinor: num, royaltiesEarnedMinor: num, payoutsReceivedMinor: num, refundsMinor: num,
  chargebacksMinor: num, feesMinor: num, costsMinor: num, netMinor: num, entryCount: num,
});
export const FinanceReport = o({
  report: o({
    basis: z.enum(["actual", "forecast"]), fromMonth: str, toMonth: str,
    totals: z.array(FinanceGroupTotals), byBusiness: z.array(FinanceGroupTotals), byBrand: z.array(FinanceGroupTotals),
    byProduct: z.array(FinanceGroupTotals), byMarketplace: z.array(FinanceGroupTotals), byMonth: z.array(FinanceGroupTotals),
  }),
});
const VenturesDiscoveryCounts = o({
  version: str, upstreams: num, mitUpstreams: num, awaitingLicenseReview: num, acaSkills: num,
  dissectionSections: num, criteria: num, totalWeight: num, gates: num, lifecycleStates: num,
  humanApprovalStates: num, collectionMaxPages: num, ipMinConsecutiveWords: num,
});
const VenturesSeoCounts = o({
  cmsAdapters: num, cmsDisabledExperimental: num, cmsExportFallbacks: num, cmsLivePublishingEnabled: num,
  readinessChecks: num, searchDataProviders: num, searchIntents: num, publishingStates: num,
  altoRankAdapterEnabled: z.literal(0), aiVisibilityActivated: z.literal(0),
});
const VenturesAcquisitionCounts = o({
  acaSkills: num,
  acaTracks: o({ strategy: num, audience: num, outreach: num, deliverability: num, content: num, operations: num }),
  acaSiteCommandsListed: num, acaAbsentCommands: num, providers: num, authoritativeCrm: z.literal("ghl"),
  funnelStages: num, replyClasses: num, outboundEnabled: z.literal(false), acaAdapterStatus: z.literal("disabled"),
  sellbirdLicenseReview: z.literal("awaiting_license_review"), sellbirdOutboundEnabled: z.literal(false),
  regimeExample: z.enum(["CAN_SPAM", "GDPR_EPRIVACY", "UK_GDPR_PECR", "CASL", "STRICTEST_DEFAULT"]),
});
const VenturesFinanceOpsCounts = o({
  services: num, brands: num, categories: num, upstreamPoweredServices: num, attributionChannels: num,
  nonActualLedgerKinds: num, roleDescriptors: num, sentinelChecklistItems: num, sentinelMandatoryItems: num,
  scheduledIntelligence: num, envVars: num, emergencyScopes: num,
});
const VenturesLicenseDecisionsCounts = o({ upstreams: num, awaitingReview: num, signedDecisions: num, permissiveRecorded: num });
const VenturesCommissioningCounts = o({ providers: num, outboundEnabledProviders: num, defaultSpendCapUsd: num });
// Handler literals + venturesRegistryCounts(): all six areas pinned from their count functions
// (ventures/discovery.ts, seo.ts, acquisition.ts, finance-ops.ts, license-decisions.ts, commissioning.ts).
export const VenturesStatus = o({
  capability: z.literal("TRINITY VENTURES"), outboundEnabled: z.literal(false),
  externalPublicationEnabled: z.literal(false), dailySpendBudgetUsd: num, verifiedRevenueUsd: num,
  authoritativeCrm: z.literal("ghl"), productionStatus: z.literal("NO-GO"),
  // Per-area shapes are exact (contracts phone-responses.ts pins them per key); the
  // record-of-union form is only so Object.entries() stays typed in the ventures screen.
  registryCounts: z.record(
    z.enum(["discovery", "seo", "acquisition", "financeOps", "licenseDecisions", "commissioning"]),
    z.union([
      VenturesDiscoveryCounts, VenturesSeoCounts, VenturesAcquisitionCounts,
      VenturesFinanceOpsCounts, VenturesLicenseDecisionsCounts, VenturesCommissioningCounts,
    ]),
  ),
  honesty: str,
});
// VenturePilotResult (ventures/pilots.ts) verbatim; evidence values stay string|number|boolean per pilot.
export const VenturesPilots = o({
  pilots: z.array(o({
    id: z.enum(["A", "B", "C", "D", "E", "F"]), name: str, classification: z.literal("sandbox_verified"), passed: bool,
    steps: z.array(o({ id: str, description: str, status: z.enum(["completed", "blocked_expected"]), evidence: str })),
    evidence: z.record(str, z.union([str, num, bool])),
    externalSideEffects: o({
      publication: z.literal(false), outbound: z.literal(false), spendUsd: z.literal(0),
      networkCalls: z.literal(0), externalWrites: z.literal(0),
    }),
    limitations: z.array(str),
  })),
  honesty: str,
});
// Pinned from listOffers in TRIAPP apps/api/src/modules/revenue/revenue-engine.ts (CommercialOfferRecord).
export const Offers = o({
  offers: z.array(o({
    id: str, workspaceId: str, offerCode: str, name: str,
    category: z.enum(["high_ticket_service", "digital_product", "subscription", "custom_automation"]),
    activePriceCents: num, estimatedMarginBps: num,
    turnaroundDays: num, deliverables: z.array(str), active: bool,
  })),
});
// OpportunityRecord (revenue/revenue-engine.ts rankOpportunities()) verbatim.
export const Opportunities = o({
  opportunities: z.array(o({
    id: str, workspaceId: str, title: str, category: str, estimatedRevenueCents: num, expectedMarginBps: num,
    startupCostCents: num, timeToFirstSaleDays: num, riskScore: num, complianceVerified: bool,
    expectedValueScore: num, evidenceSummary: str,
    status: z.enum(["evaluated", "experimenting", "approved", "rejected"]),
  })),
});
// BookProject + KDP_PIPELINE_STAGES (revenue-engine/kdp.ts) verbatim; nested results nullable until recorded.
const KdpStage = z.enum([
  "opportunity", "research", "brief", "rights", "outline", "assets", "editorial", "layout",
  "preflight", "financial", "approval", "package", "confirmation", "monitoring",
]);
const KdpBookSpecs = o({
  trimWidthIn: num, trimHeightIn: num, ink: z.enum(["black_white", "standard_color", "premium_color"]),
  paper: z.enum(["white", "cream", "color"]), illustrationCount: num, singleSided: bool, bleed: bool, pageCount: num,
});
const KdpPreflight = o({
  pageCount: num, trimWidthIn: num, trimHeightIn: num, bleedIn: num, interiorPageWidthIn: num, interiorPageHeightIn: num,
  gutterMarginIn: num, outsideMarginMinIn: num, topBottomMarginMinIn: num, spineWidthIn: num, spineTextAllowed: bool,
  coverWidthIn: num, coverHeightIn: num, warnings: z.array(str), errors: z.array(str), passed: bool,
});
const KdpRoyaltyQuote = o({
  scheduleVersion: str, marketplace: str, currency: str, format: z.enum(["paperback", "hardcover", "ebook"]),
  listPriceMinor: num, royaltyRateBps: num, grossRoyaltyMinor: num, printingCostMinor: num, royaltyPerUnitMinor: num,
  trimClass: z.enum(["regular", "large"]).nullable(), warnings: z.array(str),
});
export const KdpProjects = o({
  projects: z.array(o({
    id: str, workspaceId: str, businessId: str,
    category: z.enum(["adult_coloring", "bold_easy_coloring", "educational_coloring", "childrens_activity", "puzzle", "planner_journal", "workbook", "nonfiction_guide", "fiction", "other"]),
    workingTitle: str, subtitle: str, authorName: str, language: str, specs: KdpBookSpecs, stage: KdpStage,
    stageHistory: z.array(o({ stage: KdpStage, enteredAt: str, completedAt: str.nullable(), evidenceRef: str.nullable(), actor: str })),
    aiDeclaration: o({
      text: z.enum(["none", "ai_generated", "ai_edited"]), images: z.enum(["none", "ai_generated", "ai_edited"]),
      translations: z.enum(["none", "ai_generated", "ai_edited"]), tools: z.array(str),
    }).nullable(),
    rightsScreen: o({ passed: bool, hits: z.array(o({ term: str, field: str })), screenedFields: z.array(str) }).nullable(),
    preflight: KdpPreflight.nullable(), royaltyQuote: KdpRoyaltyQuote.nullable(),
    listPriceMinor: num.nullable(), currency: str, keywords: z.array(str), bisacCategories: z.array(str),
    description: str, asin: str.nullable(), publishedAt: str.nullable(), isSample: bool, createdAt: str, updatedAt: str,
  })),
  stages: z.array(KdpStage),
});
// Pinned from DigitalProduct and Bundle in TRIAPP apps/api/src/modules/revenue-engine/digital-products.ts.
const ProductStatus = z.enum(["draft", "publish_ready", "archived"]);
const DigitalFormat = z.enum([
  "pdf", "epub", "png", "jpeg", "svg", "zip", "xlsx", "docx", "pptx",
  "notion_template", "canva_template", "figma_file", "framer_template", "json", "mp4", "mp3",
]);
const LicenseTierId = z.enum(["personal", "commercial", "extended_commercial", "exclusive"]);
export const Products = o({
  products: z.array(o({
    id: str, workspaceId: str, businessId: str, name: str, description: str, status: ProductStatus,
    basePriceMinor: num, currency: str,
    licenseTiers: z.array(o({
      id: LicenseTierId, priceMinor: num, currency: str, maxEndProducts: num.nullable(),
      resaleOfSourceAllowed: bool, attributionRequired: bool,
    })),
    variants: z.array(o({ id: str, name: str, priceMinor: num, currency: str, fileIds: z.array(str), licenseTierId: LicenseTierId })),
    files: z.array(o({
      id: str, filename: str, format: DigitalFormat, sha256: str, byteSize: num,
      role: z.enum(["deliverable", "preview", "license_doc", "instructions"]), isPreview: bool, watermarked: bool,
    })),
    versions: z.array(o({ version: str, changelog: str, releasedAt: str, fileIds: z.array(str) })),
    ipAssetIds: z.array(str),
    claims: o({ pageCount: num.optional(), itemCount: num.optional(), formats: z.array(DigitalFormat).optional() }),
    verifiedActuals: o({ pageCount: num.optional(), itemCount: num.optional() }),
    isSample: bool, createdAt: str, updatedAt: str,
  })),
  bundles: z.array(o({
    id: str, workspaceId: str, businessId: str, name: str, componentProductIds: z.array(str), priceMinor: num,
    currency: str, componentsTotalMinor: num, discountMinor: num, discountBps: num,
    status: ProductStatus, isSample: bool, createdAt: str,
  })),
});
// Pinned from listObservedOutcomes in TRIAPP apps/api/src/modules/learning/learning-engine.ts: verified outcomes only.
export const LearningRecords = o({
  records: z.array(o({
    id: str, sourceDomain: str, outcome: str, status: str, observation: str, lessonLearned: str, proposedAction: str,
    evidenceRef: str, createdAt: str,
  })),
});

export const QuantStatus = o({
  mode: str, liveEnabled: bool, broker: o({ paper: str, live: str, liveBroker: str }),
  halts: z.array(o({ scope: str, scopeId: str, reason: str })), orderRoutingConfigured: bool, note: str,
});
export const QuantStrategies = o({ strategies: z.array(o({ id: str, version: str, description: str, attribution: str.optional() })) });
export const QuantBots = o({ bots: z.array(o({ descriptor: o({ id: str, description: str, legitimateSource: str.optional() }), status: str })) });
// OrderIntent + OrderIntentDraft (quant/orders.ts, quant/risk.ts, quant/types.ts) verbatim.
const QuantMode = z.enum(["research", "backtest", "paper", "shadow", "restricted_live"]);
export const QuantOrders = o({
  orders: z.array(o({
    id: str, idempotencyKey: str,
    draft: o({
      symbol: str, side: z.enum(["buy", "sell"]), quantity: num,
      assetClass: z.enum(["equity", "etf", "bond_etf", "commodity_etf", "fx_spot", "crypto_spot", "option", "future", "derivative", "leveraged_etf"]),
      sector: str.optional(), strategyId: str, accountId: str, mode: QuantMode, referencePrice: num,
      usesMargin: bool.optional(), leverageMultiple: num.optional(),
    }),
    state: z.enum(["draft", "risk_approved", "risk_rejected", "submitted", "partially_filled", "filled", "cancelled", "rejected", "expired"]),
    filledQuantity: num, averageFillPrice: num, riskRejections: z.array(str),
    createdAt: str, updatedAt: str, brokerOrderId: str.optional(), simulated: bool,
  })),
  mode: QuantMode,
});
// ExperimentRecord (quant/experiments.ts); params stay Record<string, number> per strategy.
const QuantExperiment = o({
  id: str, strategyId: str, strategyVersion: str, codeVersion: str, datasetFingerprint: str,
  datasetDescription: str, params: z.record(str, num), seed: num, assumptions: z.array(str),
  inSampleSharpe: num, outOfSampleSharpe: num, totalReturn: num, maxDrawdown: num,
  createdAt: str, certified: bool, certifiedBy: str.optional(),
});
export const QuantExperiments = o({ experiments: z.array(QuantExperiment), champion: QuantExperiment.nullable() });
// pause/kill answer { halt, halts } (kill adds note); resume answers { resumed, halts } (quant/emergency.ts).
const QuantHaltRecord = o({
  scope: z.enum(["global", "account", "strategy"]), scopeId: str,
  level: z.enum(["paused", "killed"]), reason: str, setBy: str, setAt: str,
});
export const QuantEmergency = z.union([
  o({ halt: QuantHaltRecord, halts: z.array(QuantHaltRecord), note: str.optional() }),
  o({ resumed: bool, halts: z.array(QuantHaltRecord) }),
]);

export const GrowthStatus = o({
  automationMode: str, outboundEnabled: bool, externalPublicationEnabled: bool, dailySpendBudgetUsd: num,
  verifiedRevenueUsd: num, honesty: str, registryCounts: o({ total: num }).optional(),
});
export const GrowthPilots = o({
  pilots: z.array(o({ id: str, name: str, classification: str, mode: str, honestLabel: str, passed: bool })),
});
export const AcquisitionDashboard = o({
  dashboard: o({
    totalProspects: num, tierAProspects: num, suppressedProspects: num, certifiedPreviews: num, totalReferrals: num,
    unitEconomics: o({
      verifiedCollectedRevenueCents: num, verifiedNetProfitCents: num, cacCents: num.nullable(), cacStatus: str,
      activeSubscriptionsCount: num, activeMrrCents: num,
    }),
  }),
});
// Pinned from listProspects and getProspectDetail in TRIAPP apps/api/src/modules/revenue/acquisition-factory.ts.
const ProspectCore = {
  id: str, businessName: str, canonicalDomain: str, country: str, marketCategory: str, contactChannel: str.nullable(), sourceProvenance: str,
  qualificationScore: num, qualificationTier: z.enum(["A", "B", "C", "DISQUALIFIED"]), suppressed: bool, stage: str, updatedAt: str,
};
export const Prospects = o({ prospects: z.array(o(ProspectCore)) });

// Pinned from GhlCapabilityEntry in TRIAPP apps/api/src/modules/integrations/ghl-sync-registry.ts. `support` and
// `sourceOfTruth` stay plain text so a value the server adds later is shown as written rather than refused.
export const GhlCapabilities = o({
  capabilities: z.array(o({ capability: str, support: str, sourceOfTruth: str, notes: str })),
});

// Pinned from PublishingPackageManifest in TRIAPP apps/api/src/modules/revenue-engine/kdp.ts. A package is always
// "manual_required": the server prepares files and a checklist, and never publishes.
export const KdpPackage = o({
  projectId: str, generatedAt: str, mode: z.literal("manual_required"), note: str,
  metadata: o({
    title: str, subtitle: str, authorName: str, language: str, description: str, keywords: z.array(str),
    bisacCategories: z.array(str), listPriceMinor: num, currency: str,
  }),
  specs: o({ trimWidthIn: num, trimHeightIn: num, ink: str, paper: str, illustrationCount: num, singleSided: bool, bleed: bool, pageCount: num }),
  preflight: o({
    pageCount: num, trimWidthIn: num, trimHeightIn: num, bleedIn: num, interiorPageWidthIn: num, interiorPageHeightIn: num,
    gutterMarginIn: num, outsideMarginMinIn: num, topBottomMarginMinIn: num, spineWidthIn: num, spineTextAllowed: bool,
    coverWidthIn: num, coverHeightIn: num, warnings: z.array(str), errors: z.array(str), passed: bool,
  }),
  royaltyQuote: o({
    scheduleVersion: str, marketplace: str, currency: str, format: str, listPriceMinor: num, royaltyRateBps: num,
    grossRoyaltyMinor: num, printingCostMinor: num, royaltyPerUnitMinor: num, trimClass: str.nullable(), warnings: z.array(str),
  }),
  aiDisclosure: o({
    disclosureRequired: bool, declaration: z.record(str, z.unknown()), statement: str,
    checklistAnswers: z.array(o({ question: str, answer: str })),
  }),
  files: z.array(o({
    role: z.enum(["interior_pdf", "cover_pdf", "ebook_epub"]), sha256: str, filename: str, sizeBytes: num,
    verification: z.record(str, z.unknown()),
  })),
  preflightRulesVersion: str, checklist: z.array(o({ step: str, detail: str, done: bool })), manifestSha256: str,
});
export const KdpPackages = o({ packages: z.array(KdpPackage) });
export type TKdpPackage = z.infer<typeof KdpPackage>;
// Pinned from getCreativeTasteProfile in TRIAPP apps/api/src/modules/learning/learning-engine.ts.
export const CreativeTaste = o({
  profile: o({
    workspaceId: str, brandProfile: str, approvedCount: num, rejectedCount: num,
    avgApprovedScore: num.nullable(), avgRejectedScore: num.nullable(), hillClimbingReady: bool,
  }),
});
// YouTubeProductionPlan (youtube/youtube-business-engine.ts) verbatim.
export const YoutubePlans = o({
  plans: z.array(o({
    id: str, workspaceId: str, channelHandle: str,
    format: z.enum(["educational_faceless", "original_ranking_editorial", "product_showcase"]),
    topic: str,
    stage: z.enum([
      "market_research", "channel_strategy", "topic_qualification", "rights_validation", "script", "storyboard",
      "media_generation", "voice", "editing", "thumbnail", "sentinel_verification", "scheduling",
      "publication_confirmed", "analytics", "learning",
    ]),
    rightsValidated: bool,
    licenseType: z.enum(["original_trinity", "licensed_stock", "public_domain", "unauthorized_viral_clip"]),
    rankingItems: z.array(o({ rank: num, title: str, commentaryHook: str })),
    revenueStatus: z.literal("forecast_only_unverified"), verifiedAdRevenueCents: z.literal(0), createdAt: str,
  })),
});

export const SkillDashboard = o({
  dashboard: o({
    totalSkillPackages: num, activeSkills: num, certifiedSkills: num, pausedSkills: num.optional(), importedProcedures: num,
    discoveredOpportunities: num, estimatedMonthlyMinutesSaved: num, evaluationRuns: num, availableTemplates: num.optional(),
  }),
});
export const SkillTemplates = o({
  templates: z.array(o({ templateId: str, name: str, department: str, pattern: str, requiresOwnerActivation: bool })),
});
export const WorkflowCatalog = o({
  totalWorkflows: num, runtimePlatform: str.optional(),
  workflows: z.array(o({ workflowId: str, family: str, owningEngine: str, executionBackend: str, requiresOwnerApproval: bool })),
});
export const ScheduleCatalog = o({
  timezone: str, totalSchedules: num,
  schedules: z.array(o({ scheduleKey: str, name: str, cronExpression: str, ownerAuthority: str, costClass: str.optional() })),
});
// BT-16: the four replies that shared the loose AutoBuild record, split by handler.
// memory-service.ts correctMemory(): correctedRecord is the contracts MemoryRecordSchema verbatim.
const ContractMemoryRecord = o({
  schemaVersion: z.literal(1), id: str, workspaceId: str,
  category: z.enum(["executive", "personal", "business", "project", "episodic", "semantic", "procedural", "creative", "technical", "commercial", "financial"]),
  epistemicType: z.enum(["verified_fact", "hypothesis", "decision"]), provenance: str, confidence: num,
  sensitivity: z.enum(["public", "internal", "confidential", "owner_private"]), content: str, createdAt: str,
});
export const MemoryCorrection = o({
  correction: o({
    supersededMemoryId: str, correctedRecord: ContractMemoryRecord,
    correctionScope: z.enum(["temporary_task", "reusable_preference", "project_rule", "permanent_memory"]),
  }),
});
// memory-service.ts forgetMemory(): archived is always true on success.
export const MemoryForgotten = o({ forgotten: o({ forgottenMemoryId: str, archived: z.literal(true) }) });
// skill-factory.ts autoBuildSkillFromRequest(); generatedSkillMarkdown only on a fresh build.
export const SkillAutoBuild = o({
  built: o({
    reusedExistingSkillId: str.nullable(), procedureId: str.nullable(), skillId: str, version: str,
    lifecycleState: z.enum([
      "DISCOVERED", "DRAFT", "SPECIFIED", "IMPLEMENTED", "TESTING", "REVIEW_REQUIRED", "CERTIFIED",
      "ACTIVE", "PAUSED", "DEPRECATED", "REJECTED", "FAILED_CERTIFICATION", "ARCHIVED", "REVOKED",
    ]),
    requiresOwnerActivation: z.literal(true), generatedSkillMarkdown: str.optional(),
  }),
});
// skill-factory.ts emergencyPause() return type verbatim (scope is declared string there).
export const SkillsEmergencyPaused = o({ paused: o({ pausedCount: num, scope: str, workspaceId: str }) });
/** @deprecated BT-16 alias: the skill auto-build reply only; memory/pause callers use their own shapes. */
export const AutoBuild = SkillAutoBuild;

export const SecurityPosture = o({
  posture: o({
    releaseBlockedByCriticalFindings: bool, blockedOrQuarantinedEvents: num, auditedAt: str,
    constitutionalGuards: o({ prepaidOnlyDailyCeilingCents: num }),
    findings: z.array(o({ severity: str, category: str, summary: str })),
  }),
});
export const WeeklyReview = o({
  review: o({
    operatingStage: str, verifiedNetProfitCents: num, verifiedRevenueCents: num, nextMilestone: str,
    activeVenturesCount: num, capturedIdeasCount: num, recommendedPriorityActions: z.array(str), generatedAt: str,
  }),
});
// PersistentGoal (intelligence/goal-and-autonomy-engine.ts) verbatim.
export const Goals = o({
  goals: z.array(o({
    id: str, workspaceId: str, businessObjective: str, targetOutcome: str, currentBaseline: str,
    successMetric: str, priority: z.enum(["low", "medium", "high", "critical"]),
    autonomyLevel: z.enum(["L0_OBSERVE", "L1_PREPARE", "L2_EXECUTE_INTERNAL", "L3_DELEGATED_EXTERNAL", "L4_CONTINUOUS_MANAGED"]),
    dependencies: z.array(str), status: z.enum(["active", "completed", "blocked", "paused"]),
    progressPct: num, supportingEvidence: z.array(str), nextAction: str, createdAt: str, updatedAt: str,
  })),
});
// IdeaInboxRecord (wealth/wealth-expansion-service.ts) verbatim; capture answers { idea, duplicateDetected }.
const IdeaRecord = o({
  id: str, workspaceId: str, title: str, normalizedTitle: str, description: str, businessArea: str,
  sourceChannel: z.enum(["tri_voice", "tri_text", "hq_console", "apex_discovery", "external_signal"]),
  priority: z.enum(["low", "normal", "high", "critical"]),
  triageStatus: z.enum(["captured", "execute_now", "research", "attach_to_project", "defer", "archive"]),
  attachedProjectId: str.nullable(), duplicateOfId: str.nullable(), createdBy: str, createdAt: str, updatedAt: str,
});
export const Ideas = o({ ideas: z.array(IdeaRecord) });
export const IdeaCreated = o({ idea: IdeaRecord, duplicateDetected: bool });
// ApexDecisionEntry (apex/apex-executive-engine.ts) for both decisions and followUpsDue.
const ApexDecisionEntry = o({
  id: str,
  kind: z.enum(["info", "recommendation", "proposed", "authorized", "completed", "failed", "unverified"]),
  title: str, jobType: str.nullable(), score: num.nullable(), reason: str.nullable(), jobId: str.nullable(),
  assigneeAgentId: str.nullable(), dueAt: str.nullable(), createdAt: str,
});
export const Decisions = o({ decisions: z.array(ApexDecisionEntry), followUpsDue: z.array(ApexDecisionEntry) });
// HermesSessionRecord (hermes/hermes-session-service.ts); modelConfig stays Record<string, unknown> as stored.
export const HermesSessions = o({
  sessions: z.array(o({
    id: str, workspaceId: str, projectId: str.nullable(), missionId: str.nullable(), ownerUserId: str,
    agentRole: z.enum(["APEX", "TRINITY", "NEXUS", "SENTINEL", "FINANCE"]), hermesSessionRef: str,
    modelConfig: z.record(str, z.unknown()), status: z.enum(["active", "paused", "closed"]),
    createdAt: str, updatedAt: str,
  })),
});
export const AuditLogs = o({
  logs: z.array(o({ id: str, actorId: str, action: str, resourceType: str, resourceId: str, outcome: str, createdAt: str })),
});
export const PushTokens = o({
  pushTokens: z.array(o({ id: str, platform: str, tokenLast4: str, status: str, lastSeenAt: str.nullable().optional() })),
});
export const PushRegistered = o({ pushToken: o({ id: str, tokenLast4: str, status: str }), pushSending: str });
// EmergencyControlRecordSchema (packages/contracts) as returned by emergency-controls.ts setControl();
// unlike the BT-07 read-back below, reason/updatedBy/updatedAt are always present strings here.
export const EmergencyControl = o({
  control: o({
    scopeType: z.enum([
      "global_paid_execution", "global_external_comms", "global_autonomous_missions",
      "workspace", "project", "agent", "provider",
    ]),
    scopeId: str, halted: bool, reason: str, updatedBy: str, updatedAt: str,
  }),
});

// Missions (BT-02, bound 2026-12-22): packages/contracts MissionContractSchema verbatim.
export const Mission = o({
  schemaVersion: z.literal(1), id: str.min(1), workspaceId: str.min(1), projectId: str.min(1),
  objective: str.min(1), priority: z.enum(["low", "normal", "high", "critical"]),
  autonomyLevel: num, budgetCapCents: num, 
  status: z.enum(["proposed", "approved", "running", "paused", "completed", "failed", "cancelled"]),
  stopConditions: z.array(str), createdAt: str,
});
export const MissionList = o({ missions: z.array(Mission) });
// BT-02 remainder (phone slice): quality_inspections rows as phone-read-service.ts maps them.
// criticalDefects is the stored JSON verbatim; the server defaults it to an empty list.
const inspectionShape = {
  id: str, targetType: str, targetId: str, inspector: str, passed: bool,
  criticalDefects: z.array(z.unknown()), evidenceSummary: str, inspectedAt: str,
};
export const MissionDetail = o({
  mission: Mission,
  steps: z.array(o({
    id: str, kind: str, status: str, estimatedCostCents: num, agentId: str.nullable(),
    lastError: str.nullable(), createdAt: str, updatedAt: str,
  })),
  traces: z.array(o({
    id: str, agentId: str, capabilityId: str, status: str, costCents: num,
    durationMs: num, evidenceRef: str, recordedAt: str,
  })),
  agents: z.array(o({ sessionId: str, agentRole: str, status: str, updatedAt: str })),
  // Null only when the deployment has no phone service; otherwise model-usage sums
  // for this mission (zero recorded is not zero spent elsewhere, per its basis note).
  cost: o({
    modelCostCents: num, inputTokens: num, outputTokens: num, modelCalls: num, basis: str,
  }).nullable(),
  inspections: z.array(o(inspectionShape)),
});

// Pause/halt read-back (BT-07, bound 2026-12-22): GET /v1/controls/emergency handler.
// An absent stored row is halted:false with null reason/updatedBy/updatedAt, stated as-is.
export const EmergencyScopeState = o({
  scopeType: str, scopeId: str, halted: bool,
  reason: str.nullable(), updatedBy: str.nullable(), updatedAt: str.nullable(),
});
export const EmergencyState = o({ controls: z.array(EmergencyScopeState), halted: bool });

export type TWorkspace = z.infer<typeof Workspace>;
export type TJarvisResult = z.infer<typeof JarvisResult>;
export type TVoiceSession = z.infer<typeof VoiceSession>;
export type TBriefing = z.infer<typeof Briefing>;
export type TApproval = z.infer<typeof Approval>;
export type TAgent = z.infer<typeof Agent>;
export type TMemoryRecord = z.infer<typeof MemoryRecord>;
export type TProfitLoss = z.infer<typeof ProfitLoss>;

// ---- Department readings, pinned 2026-12-22 from the TRIAPP handlers and their types at commit 8856a58 ----
// Each envelope matches the object the handler passes to sendJson; item fields match the named TypeScript type.
const strs = z.array(str);

// Marketing: integrations/external-adapters.ts (ApprovedApifyActorPolicy), revenue/acquisition-factory.ts, growth/upstreams.ts.
export const ApifyActors = o({ actors: z.array(o({ actorId: str, purpose: str, permittedSources: strs, maxItemsAllowed: num, maxCostCentsPerRun: num, retentionDays: num })) });
export const MarketProfile = o({
  countryCode: str, marketName: str, language: str, currency: str, timezone: str, permittedContactChannels: strs,
  regulatoryFramework: str, priorityCategories: strs, commercialRestrictions: strs,
});
export const Markets = o({ markets: z.array(MarketProfile) });
export const UnitEconomics = o({
  unitEconomics: o({
    verifiedCollectedRevenueCents: num, verifiedNetProfitCents: num, totalAcquisitionCostCents: num, payingCustomersCount: num,
    cacCents: num.nullable(), cacStatus: str, activeSubscriptionsCount: num, activeMrrCents: num,
  }),
});
export const PilotReport = o({
  report: o({
    pilotName: str, baselineCurrency: str, prospectsResearched: num, qualifiedTierA: num, suppressedContacts: num, certifiedPreviews: num,
    verifiedPaidSales: num, verifiedRevenueCents: num, totalAcquisitionExpenseCents: num, verifiedNetProfitCents: num,
    cacCents: num.nullable(), cacStatus: str, pilotSucceeded: bool, honestStatus: str, reportedAtUtc: str,
  }),
});
export const Portfolio = o({
  items: z.array(o({
    id: str, title: str, ownershipType: str, deliverableType: str, customerAuthorizationVerified: bool,
    publishingRestrictions: str.nullable(), verifiedEvidenceSummary: str.nullable(), createdAt: str,
  })),
});
export const GrowthUpstreams = o({
  upstreams: z.array(o({ id: str, repo: str, url: str, pinnedSha: str, license: str, licenseNote: str, reviewedAt: str, verdict: str, integrationMode: str })),
  registryCounts: o({ total: num, sapperConcepts: num, sellbirdSurfaces: num, marketingSkills: num, byOwner: z.record(str, num), byCatalogueCategory: z.record(str, num) }),
  honesty: str,
});

// Finance: revenue-engine/portfolio-finance.ts (ForecastVsActualLine), wealth/wealth-expansion-service.ts.
export const ForecastVsActual = o({ lines: z.array(o({ groupKey: str, currency: str, forecastNetMinor: num, actualNetMinor: num, varianceMinor: num })) });
export const WealthCenter = o({
  report: o({
    workspaceId: str, operatingStage: str,
    verifiedFinancials: o({
      grossSalesCents: num, collectedRevenueCents: num, settledCashCents: num, refundsCents: num, chargebacksCents: num,
      paymentFeesCents: num, providerCostsCents: num, operatingExpensesCents: num, netProfitCents: num,
    }),
    milestones: z.array(o({
      id: str, label: str, targetMonthlyProfitCents: num, currentVerifiedProfitCents: num, remainingGapCents: num, achieved: bool,
      aspirationalOnly: bool, requiredSalesVolumeAtUnitMargin: num.nullable(), confidence: z.enum(["verified", "evidence_pending", "aspirational"]),
      nextRecommendedAction: str,
    })),
    activeVenturesCount: num, capturedIdeasCount: num, artCollectionsCount: num, validatedPlaybooksCount: num,
    aspirationalDisclosure: str, generatedAt: str,
  }),
});
export const WealthReadiness = o({
  readiness: o({
    workspaceId: str, fullyAutonomousReady: bool, dimensions: z.record(str, str),
    evidenceSummary: o({ activeProductsCount: num, publishedVerifiedFunnelsCount: num, verifiedPaidOrdersCount: num, deliveryRecordsCount: num, activePlaybooksCount: num }),
    evaluatedAt: str,
  }),
});
export const WealthVentures = o({
  ventures: z.array(o({
    id: str, name: str, businessModel: str, operatingStage: str, targetCustomer: str, problemStatement: str,
    estimatedUnitPriceCents: num, estimatedUnitCostCents: num, validationBudgetCents: num, gates: z.record(str, bool),
    launchApproved: bool, ownerApprovedBy: str.nullable(), createdAt: str, updatedAt: str,
  })),
});
export const ArtCollections = o({
  collections: z.array(o({
    id: str, title: str, tier: str, editionSize: num, physicalEngineeringValidated: bool, manufacturable: bool,
    totalDirectCostCents: num, contributionMarginCents: num, contributionMarginPct: num, economicallyViable: bool, createdAt: str, updatedAt: str,
  })),
});
export const Playbooks = o({
  playbooks: z.array(o({
    id: str, slug: str, title: str, category: str, version: num, preconditions: strs, steps: strs, estimatedCostCents: num,
    riskLevel: z.enum(["low", "medium", "high", "critical"]), approvalRequired: bool, successCriteria: str, validated: bool, createdAt: str, updatedAt: str,
  })),
});

// Sales: revenue-engine/business-registry.ts, marketplaces.ts, pilot-catalogue.ts, commerce/commerce-ledger.ts (getAgenticCatalog).
export const BusinessTypes = o({
  workspaceId: str,
  businessTypes: z.array(o({ id: str, priority: z.enum(["P0", "P1", "P2"]), displayName: str, defaultBrand: str, description: str, candidateMarketplaces: strs })),
  brands: z.array(o({ id: str, displayName: str, focus: str })),
});
export const Businesses = o({ businesses: z.array(BusinessEntity) });
const MarketplaceConnection = o({
  marketplaceId: str, businessId: str.nullable(), state: str, presentCredentialKeys: strs, missingCredentialKeys: strs,
  setupInstructions: str, lastVerifiedAt: str.nullable(), verificationEvidenceRef: str.nullable(), lastError: str.nullable(), updatedAt: str,
});
export const Marketplaces = o({
  marketplaces: z.array(o({
    definition: o({
      id: str, displayName: str, requiredCredentialKeys: strs, setupInstructions: str, manualOnly: bool,
      capabilities: o({ apiListing: bool, apiOrdersRead: bool, apiPayoutsRead: bool, manualPublishing: bool, reportImport: bool }),
    }),
    connection: MarketplaceConnection.nullable(), apiConnected: bool,
  })),
  connections: z.array(MarketplaceConnection),
});
export const PilotCatalogue = o({
  pilots: z.array(o({
    id: str, kind: str, businessTypeId: str, brandId: str, title: str, status: str, isSample: bool, targetMarketplaces: strs,
    planningPriceMinor: num, currency: str, contents: strs, productionChecklist: strs,
    fixtureAssets: z.array(o({ filename: str, role: str, isSample: bool, sampleDescriptor: str, sha256: str })),
  })),
  honesty: str,
});
export const AgenticCatalog = o({
  catalog: o({
    catalogSchemaVersion: str, workspaceId: str, generatedAt: str,
    offers: z.array(o({
      stableId: str, code: str, name: str, priceCents: num, currency: str, availableForCheckout: bool, fulfillmentProcess: str,
      refundPolicy: str, termsSummary: str, supportedActions: strs,
    })),
  }),
});

// Ventures: ventures/discovery.ts, finance-ops.ts, license-decisions.ts, commissioning.ts.
export const VentureUpstreams = o({
  upstreams: z.array(o({
    id: str, name: str, pinnedSha: str, license: str, verdict: str, skillCount: num.optional(), auditedReadOnly: bool, executed: bool,
    vendored: bool, installerRun: bool, integrationMode: str, notes: strs,
  })),
  honesty: str,
});
export const VentureServices = o({
  services: z.array(o({
    id: str, name: str, brand: str, category: str, deliveryModel: str, priceRangeMinor: o({ min: num, max: num, currency: str }),
    priceStatus: str, priceConfigurable: bool, upstreamPowered: bool, licenseGateRequired: bool, description: str,
  })),
  honesty: str,
});
export const VentureSchedules = o({
  schedules: z.array(o({
    id: str, cadence: str, title: str, description: str, autoExternalCampaign: bool, autoBusinessCreation: bool,
    requiresOwnerApprovalForExternalAction: bool, outputs: strs,
  })),
  honesty: str,
});
export const LicenseDecisions = o({
  upstreams: z.array(o({
    id: str, name: str, license: str, pinnedRevision: str, copyleftOrRestricted: bool, recommendedDecision: str, obligations: strs,
    commercialOption: str, initialState: str, effectiveState: str,
    signedDecision: o({ upstreamId: str, state: str, approver: str, actorKind: str, decidedAt: str, rationale: str, counselReviewed: bool, reviewBy: str.optional() }).nullable(),
  })),
  ownerSignOff: str, honesty: str,
});
export const Commissioning = o({
  providers: z.array(o({ provider: str, enabled: bool, configured: bool, ready: bool, authMode: str, outboundEnabled: bool, blockers: strs, guidance: strs })),
  anyReady: bool, networkCallsMade: num, honesty: str,
});

// Trading (paper only): quant/risk.ts, emergency.ts, upstream.ts, brokers.ts, quant-desk.ts, division.ts.
const QuantHalt = o({ scope: str, scopeId: str, level: str, reason: str, setBy: str, setAt: str });
export const QuantRiskPolicy = o({
  riskLimits: o({
    maxOrderNotional: num, maxPositionNotional: num, maxGrossExposurePct: num, maxAssetExposurePct: num, maxSectorExposurePct: num,
    maxDailyLoss: num, maxDrawdownPct: num, maxOrdersPerHour: num, maxOpenOrders: num, minCashReserve: num,
    universe: strs, authorizedStrategies: strs, authorizedAccounts: strs,
    capabilities: o({ allowShort: bool, allowLeverage: bool, allowMargin: bool, allowOptions: bool, allowFutures: bool, allowDerivatives: bool, approvedCryptoSymbols: strs }),
  }),
  mode: str, liveEnabled: bool, halts: z.array(QuantHalt),
});
export const QuantUpstream = o({
  repo: str, pinnedSha: str, license: str, integration: str,
  strategies: z.array(o({
    id: str, name: str, methodologySummary: str, instruments: strs, frequency: str, limitations: strs, costs: str, risk: str,
    classification: str, certificationStatus: str, liveCertified: bool,
  })),
  certificationMatrix: z.array(o({ id: str, classification: str, certificationStatus: str, liveCertified: bool, backtest: str, outOfSample: str, paper: str })),
  bots: z.array(o({ id: str, description: str, legitimateSource: str, reportingDelay: str, realTime: bool, status: str })),
  desks: z.array(o({ id: str, namedAfter: str, externalReference: str, trinityCapability: str, officialIntegration: bool, partnership: bool, status: str, note: str })),
  honesty: str,
});
export const QuantBrokers = o({
  brokers: z.array(o({
    id: str, name: str, supportedAssetClasses: strs, geographicRestrictions: str, accountRequirements: str, authMethod: str, orderTypes: strs,
    feesNote: str, tradingHours: str, sandboxAvailability: z.enum(["available", "limited", "none"]), paperFirst: bool, defaultEnvironment: str,
    reconciliation: o({ supported: bool, method: str }),
  })),
  mode: str, liveEnabled: bool, honesty: str,
});
export const QuantDesk = o({
  coordinator: str, mode: str, liveEnabled: bool,
  workflows: z.array(o({
    id: str, cadence: str, coordinator: str, mode: str, checkpoints: strs,
    steps: z.array(o({ id: str, description: str, marketCalendar: str, costMinimization: str })),
  })),
  sentinelChecklist: strs,
  omniRoutePolicy: o({
    order: strs, neokensDailyCapUsd: num, prepaidOnly: bool, autoTopUp: bool, selectionCriteria: strs,
    brokerCredentialsAccessibleToResearchModels: bool, untestedCompatibilityClaimed: bool,
  }),
});
export const QuantDivision = o({
  report: o({
    divisionId: str, mode: str, environment: str, tradingCapital: num, verifiedBusinessRevenue: num, operatingProfit: num, availableBusinessCash: num,
    capitalDeposits: num, capitalWithdrawals: num, transfersIn: num, transfersOut: num, netCapitalContributed: num, verifiedTradingLosses: num,
    operationalExpenses: num, profitDistributions: num,
    simulatedPnl: o({ amount: num, includedInRevenue: bool, includedInOperatingProfit: bool, includedInAvailableCash: bool }),
    riskBudget: o({
      maxTradingCapital: num, maxOperationalExpenses: num, maxVerifiedLoss: num, capitalUtilization: num, remainingCapitalCapacity: num,
      remainingOperationalExpenseBudget: num, verifiedLossBudgetBreached: bool,
    }),
    entryCount: num, disclaimer: str,
  }),
  honesty: str,
});

// Operations and control: hermes/hermes-session-service.ts (listRecoverableSessions), integrity/integrity-engine.ts.
export const RecoverableSessions = o({ sessions: z.array(o({ id: str, agentRole: str, status: str, turnsStored: num, updatedAt: str })) });
export const JOURNEY_STATUSES = ["unverified", "static_verified", "sandbox_verified", "live_verified", "physical_device_verified", "externally_blocked", "failed"] as const;
export const IntegrityJourneys = o({
  journeys: z.array(o({ journeyId: str, title: str, status: z.enum(JOURNEY_STATUSES), verificationMethod: str, evidenceRef: str, blockerReason: str.nullable() })),
});
export const ReleaseGate = o({
  gate: o({ approvedForProduction: bool, evaluatedAt: str, blockingReasons: strs, checks: z.array(o({ gateId: str, name: str, passed: bool, detail: str })) }),
});

// The last three department readings: acquisition-factory.ts (getProspectDetail), packages/contracts domain.ts
// (AgentManifestSchema, the same shape as Agent above), commerce/design-showroom.ts.
export const ProspectDetail = o({
  detail: o({
    prospect: o({ ...ProspectCore, scoreBreakdown: z.record(str, z.unknown()), createdAt: str }),
    marketProfile: MarketProfile,
    communicationEligibility: o({ eligible: bool, blockedBySuppression: bool, regulatoryFramework: str, reasons: strs }),
    previews: z.array(o({ id: str, previewType: str, estimatedCostCents: num, sentinelScore: num, sentinelCertified: bool, privateAssetId: str.nullable(), createdAt: str })),
    nextRecommendedAction: str,
  }),
});
export const AcquisitionRoles = o({ roles: z.array(Agent), count: num });
export const ShowroomCatalog = o({
  brandPreset: str,
  palettes: z.array(o({ index: num, name: str, description: str, colors: strs })),
  rooms: strs, styles: strs, concepts: strs,
  catalog: z.array(o({ id: str, sku: str, name: str, category: str, finish: str, price: num, currency: str, brandPreset: str })),
});

// ---- Phone frontend-completion routes, pinned 2026-12-22 from apps/api/src/http/routes.ts
// and apps/api/src/modules/phone/phone-read-service.ts. Where a provider is not commissioned
// (YouTube OAuth, Firebase, object storage, personal connectors) the reply says so with
// literal false/null fields; those literals are pinned here so the app can never render
// a connection, upload, metric or delivery the server did not claim. ----

// BT-07 remainder: GET /v1/controls/pause-state. Trading halts are QuantEmergencyControls.list().
export const PauseState = o({
  controls: z.array(EmergencyScopeState), halted: bool,
  trading: o({ mode: str, liveEnabled: bool, halts: z.array(QuantHaltRecord) }),
  skills: o({
    paused: z.array(o({
      skillId: str, version: str, name: str, department: str, lifecycleState: str, updatedAt: str,
    })),
    pausedCount: num,
  }),
});

// BT-03/BT-04 studio lists. Projects are creative_campaigns rows; assets are private_assets.
export const StudioProjects = o({
  projects: z.array(o({
    id: str, projectId: str.nullable(), title: str, commercialObjective: str, status: str,
    budgetCapCents: num, createdAt: str, updatedAt: str,
  })),
});
export const StudioAssets = o({
  assets: z.array(o({
    id: str, assetType: str, filename: str, mimeType: str, byteSize: num, sha256: str,
    version: num, createdAt: str, updatedAt: str,
  })),
  mediaJobs: z.array(o({
    id: str, campaignId: str, sceneId: str.nullable(), provider: str, model: str,
    generationType: str, status: str, estimatedCostCents: num, actualCostCents: num.nullable(),
    providerJobRef: str.nullable(), createdAt: str, updatedAt: str,
  })),
});
// BT-04: per-criterion scores are not stored, so scoresByCriterion is always null with its note.
export const StudioEvaluations = o({
  evaluations: z.array(o({ ...inspectionShape, scoresByCriterion: z.null(), scoresNote: str })),
});

// BT-03/BT-10 signed downloads: an HMAC token for one exact asset/package file.
// delivery is token-only until object storage is commissioned; no bytes are served.
const tokenOnlyDelivery = z.literal("token_only_object_storage_uncommissioned");
export const StudioAssetSignedDownload = o({
  download: o({
    kind: z.literal("asset"), assetId: str, filename: str, sha256: str, token: str,
    expiresAt: str, delivery: tokenOnlyDelivery, note: str,
  }),
});
export const KdpPackageSignedDownload = o({
  download: o({
    kind: z.literal("kdp_package_file"), projectId: str, packageId: str, fileRole: str,
    filename: str.nullable(), sha256: str.nullable(), manifestSha256: str, status: str,
    token: str, expiresAt: str, delivery: tokenOnlyDelivery, note: str,
  }),
});
// BT-10 checklist persistence on the stored package row.
export const KdpChecklist = o({
  projectId: str, packageId: str,
  checklist: z.array(o({ step: str, detail: str.optional(), done: bool })),
});

// BT-11 GHL sync read-back from integration_sync_mappings; live GHL state is not claimed.
export const GhlSyncRecords = o({
  records: z.array(o({
    id: str, externalAccountId: str, externalEntityType: str, internalEntityId: str,
    externalEntityId: str, sourceOfTruth: str, lastKnownVersion: num, syncStatus: str,
    conflictState: str.nullable(), payloadChecksum: str, lastSyncedAt: str,
    lastVerifiedAt: str.nullable(), readAfterWriteVerified: bool,
  })),
  honesty: str,
});

// BT-12 orders with payment/refund/delivery state derived from the stored order status.
export const CommerceOrders = o({
  orders: z.array(o({
    id: str, productId: str, customerRef: str, amountCents: num, status: str,
    paymentState: z.enum(["unpaid", "refunded", "disputed", "processor_verified"]),
    externalPaymentId: str.nullable(), entitlementStatus: str.nullable(),
    entitlementGrantedAt: str.nullable(),
    delivery: o({ id: str, artifactCount: num, deliveredAt: str }).nullable(),
    createdAt: str, updatedAt: str,
  })),
});

// BT-17 campaigns/brands/Shorts read-back.
export const MarketingCampaigns = o({
  revenueCampaigns: z.array(o({
    id: str, businessId: str.nullable(), name: str, channel: str, status: str,
    approvalId: str.nullable(), createdAt: str, updatedAt: str,
  })),
  creativeCampaigns: z.array(o({
    id: str, title: str, commercialObjective: str, status: str, budgetCapCents: num,
    createdAt: str, updatedAt: str,
  })),
});
// Brand JSON columns are passed through parsed, verbatim; their inner shape is the server's.
export const MarketingBrands = o({
  brands: z.array(o({
    id: str, brandName: str, positioning: str, voiceTone: str,
    palette: z.unknown(), typography: z.unknown(),
    prohibitedElements: z.unknown(), approvedClaims: z.unknown(),
    createdAt: str, updatedAt: str,
  })),
});
export const YoutubeShorts = o({
  shorts: z.array(o({
    id: str, campaignId: str, approvedAssetId: str, approvedAssetVersion: num, caption: str,
    scheduledFor: str, timezone: str, status: str,
    uploadState: z.literal("not_uploaded_no_youtube_oauth_readback"),
  })),
  honesty: str,
});
// BT-09: fail-closed without OAuth — connected is literally false, channel/uploads/metrics null.
export const YoutubeStatus = o({
  connected: z.literal(false), oauthConfigured: bool, state: str,
  channel: z.null(), uploads: z.null(), metrics: z.null(), plansCount: num,
  rightsLedger: str, note: str,
});

// BT-18 customer/funnel lists. The customer list carries the email domain only, never the address.
export const CommerceCustomers = o({
  customers: z.array(o({
    id: str, fullName: str, emailDomain: str.nullable(), acquisitionSource: str,
    consentStatus: str, journeyState: str, externalGhlContactId: str.nullable(),
    ambiguousMergeFlagged: bool, createdAt: str, updatedAt: str,
  })),
});
export const CommerceFunnels = o({
  funnels: z.array(o({
    id: str, name: str, offerCode: str, funnelUrl: str, checkoutConfigured: bool,
    fulfillmentConnected: bool, mobileVerified: bool, sandboxCheckoutVerified: bool,
    published: bool, visitorsCount: num, checkoutInitiations: num, completedPurchases: num,
    paymentFailures: num, version: num, createdAt: str, updatedAt: str,
  })),
});

// BT-20 storefront reading: checkout is at most configured, never live-verified here,
// and no live store page URL is stored (storePageUrl is always null, with its note).
export const Storefront = o({
  products: z.array(o({
    id: str, code: str, name: str, priceCents: num, currency: str, checkoutEnabled: bool,
    checkoutState: z.enum(["configured_not_live_verified", "closed"]), createdAt: str,
  })),
  listings: z.array(o({
    id: str, businessId: str.nullable(), productRef: str, externalId: str.nullable(),
    status: str, listingHash: str, storePageUrl: z.null(), updatedAt: str, storePageNote: str,
  })),
  funnels: z.array(o({
    id: str, name: str, offerCode: str, funnelUrl: str, checkoutConfigured: bool, published: bool,
  })),
  previewAssets: z.array(o({
    id: str, filename: str, sha256: str,
    signedDownloadRoute: z.literal("/v1/studio/assets/signed-download"),
  })),
});

// BT-01 manual calendar events only; sync is literally not connected, provider null.
export const CalendarEvents = o({
  events: z.array(o({
    id: str, title: str, startsAt: str, endsAt: str.nullable(), timezone: str, source: str,
    externalRef: str.nullable(), lastSyncedAt: str.nullable(),
    reminderMinutesBefore: num.nullable(), createdBy: str, createdAt: str, updatedAt: str,
  })),
  sync: o({ state: str, provider: z.null(), lastSyncedAt: z.null(), note: str }),
});
// The create reply is the stored subset, not the full event row.
export const CalendarEventCreated = o({
  event: o({ id: str, title: str, startsAt: str, source: str, lastSyncedAt: z.null() }),
});

// BT-05 APEX threads stored on the server.
export const ApexThreads = o({
  threads: z.array(o({
    id: str, title: str, createdBy: str, messageCount: num, createdAt: str, updatedAt: str,
  })),
});
export const ApexThreadCreated = o({
  thread: o({ id: str, title: str, createdAt: str, updatedAt: str }),
});
export const ApexThreadDetail = o({
  thread: o({ id: str, title: str, createdBy: str, createdAt: str, updatedAt: str }),
  messages: z.array(o({
    id: str, role: str, content: str, missionId: str.nullable(), createdAt: str,
  })),
});
export const ApexThreadMessageCreated = o({
  message: o({ id: str, threadId: str, role: str, missionId: str.nullable(), createdAt: str }),
});
export const ApexThreadDeleted = o({ id: str, deleted: z.literal(true) });

// BT-13 signed upload intent + hash-bound completion. Byte storage is metadata-only
// until object storage is commissioned; a replayed completion omits storage.
export const UploadSigned = o({
  intentId: str, token: str, expiresAt: str, status: z.literal("awaiting_bytes"),
  storage: z.literal("object_storage_uncommissioned_metadata_only"), note: str,
});
export const UploadComplete = o({
  intentId: str, status: z.literal("completed"), assetId: str.nullable(),
  deduplicated: bool, storage: str.optional(),
});

// BT-15 personal connectors, consent-scoped and fail-closed: nothing is connected or synced.
export const PersonalConnectors = o({
  connectors: z.array(o({
    id: str, label: str, state: str, consentScope: str,
    lastSyncedAt: z.null(), businessDataMixed: z.literal(false),
  })),
  quietHours: o({ start: str, end: str, source: str }),
  honesty: str,
});

// BT-08/BT-21 push sending status: closed-app alerts and call-like ringing are literally off.
export const PushStatus = o({
  registeredTokens: num, sending: str,
  closedAppAlerts: z.literal(false), callLikeRinging: z.literal(false), note: str,
});
