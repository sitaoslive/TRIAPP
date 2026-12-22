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
});
export const ApprovalList = o({ approvals: z.array(Approval) });
export const ApprovalResponse = o({ approval: Approval });

export const Agent = o({
  agentId: str, name: str, mission: str, responsibility: str.optional(),
  toolAllowlist: z.array(str).optional(), maxAutonomyLevel: num, maxCostCentsPerRun: num, maxTurns: num.optional(),
});
export const AgentList = o({ agents: z.array(Agent), totalRegistered: num });
export const AgentReadiness = o({
  readiness: o({
    status: str, registeredTools: z.array(str),
    agents: z.array(o({ agentId: str, allowedTools: z.array(str), blockedTools: z.array(str) })).optional(),
  }),
  hermesTransports: z.unknown().optional(),
});
export const Heartbeats = o({ heartbeats: z.array(z.record(str, z.unknown())) });
export const Teams = o({ teams: z.record(str, z.array(str)) });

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
export const ProvidersHealth = o({
  providers: z.record(str, o({ configured: bool, healthy: bool.optional(), reason: str.optional() })),
});

export const ProfitLoss = o({
  grossSalesCents: num, collectedRevenueCents: num, settledCashCents: num, refundsCents: num, chargebacksCents: num,
  paymentFeesCents: num, providerCostsCents: num, operatingExpensesCents: num, netProfitCents: num,
});
export const PnlResponse = o({ summary: ProfitLoss });

export const MemoryRecord = o({
  id: str, category: str, epistemicType: str, provenance: str, confidence: num, sensitivity: str, content: str, createdAt: str,
});
export const MemoryList = o({ records: z.array(MemoryRecord) });
export const MemoryConflicts = o({ conflicts: z.array(z.record(str, z.unknown())) });
export const MemoryExplain = o({
  explanation: o({
    query: str, explanationSummary: str,
    matchedRecords: z.array(o({ id: str, content: str, provenance: str, confidence: num })),
    activeConflicts: z.array(z.record(str, z.unknown())),
  }),
});

export const Inbox = o({
  conversations: z.array(o({
    id: str, customerId: str, channel: str, latestMessage: str, intent: str, urgency: str,
    assignedAgentId: str.nullable(), unread: bool,
  })),
});
export const SearchResults = o({ results: z.unknown() });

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
export const VenturesStatus = o({
  capability: str, outboundEnabled: bool, externalPublicationEnabled: bool, dailySpendBudgetUsd: num, verifiedRevenueUsd: num,
  authoritativeCrm: str, productionStatus: str, registryCounts: z.record(str, z.record(str, z.unknown())), honesty: str,
});
export const VenturesPilots = o({
  pilots: z.array(o({
    id: str, name: str, classification: str, passed: bool,
    steps: z.array(o({ id: str, description: str, status: str, evidence: str })),
    evidence: z.record(str, z.union([str, num, bool])),
    externalSideEffects: o({ publication: bool, outbound: bool, spendUsd: num, networkCalls: num, externalWrites: num }),
    limitations: z.array(str),
  })),
  honesty: str,
});
// Pinned from listOffers in TRIAPP apps/api/src/modules/revenue/revenue-engine.ts (CommercialOfferRecord).
export const Offers = o({
  offers: z.array(o({
    id: str, workspaceId: str, offerCode: str, name: str, category: str, activePriceCents: num, estimatedMarginBps: num,
    turnaroundDays: num, deliverables: z.array(str), active: bool,
  })),
});
export const Opportunities = o({ opportunities: z.array(z.record(str, z.unknown())) });
export const KdpProjects = o({ projects: z.array(z.record(str, z.unknown())), stages: z.array(str).optional() });
// Pinned from DigitalProduct and Bundle in TRIAPP apps/api/src/modules/revenue-engine/digital-products.ts.
export const Products = o({
  products: z.array(o({
    id: str, workspaceId: str, businessId: str, name: str, description: str, status: z.enum(["draft", "publish_ready", "archived"]),
    basePriceMinor: num, currency: str, isSample: bool, createdAt: str, updatedAt: str,
    variants: z.array(o({ id: str, name: str, priceMinor: num, currency: str })),
    files: z.array(o({ id: str, filename: str, role: str, isPreview: bool })),
  })),
  bundles: z.array(o({
    id: str, businessId: str, name: str, componentProductIds: z.array(str), priceMinor: num, currency: str,
    status: z.enum(["draft", "publish_ready", "archived"]), isSample: bool,
  })).optional(),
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
export const QuantOrders = o({ orders: z.array(z.record(str, z.unknown())), mode: str });
export const QuantExperiments = o({ experiments: z.array(z.record(str, z.unknown())), champion: z.unknown().nullable().optional() });
export const QuantEmergency = z.record(str, z.unknown());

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
  qualificationScore: num, qualificationTier: str, suppressed: bool, stage: str, updatedAt: str,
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
export const YoutubePlans = o({ plans: z.array(z.record(str, z.unknown())) });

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
export const AutoBuild = z.record(str, z.unknown());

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
export const Goals = o({ goals: z.array(z.record(str, z.unknown())) });
export const Ideas = o({ ideas: z.array(z.record(str, z.unknown())) });
export const IdeaCreated = z.record(str, z.unknown());
export const Decisions = o({ decisions: z.array(z.record(str, z.unknown())), followUpsDue: z.array(z.record(str, z.unknown())) });
export const HermesSessions = o({ sessions: z.array(z.record(str, z.unknown())) });
export const AuditLogs = o({
  logs: z.array(o({ id: str, actorId: str, action: str, resourceType: str, resourceId: str, outcome: str, createdAt: str })),
});
export const PushTokens = o({
  pushTokens: z.array(o({ id: str, platform: str, tokenLast4: str, status: str, lastSeenAt: str.nullable().optional() })),
});
export const PushRegistered = o({ pushToken: o({ id: str, tokenLast4: str, status: str }), pushSending: str });
export const EmergencyControl = o({ control: z.record(str, z.unknown()) });

// Missions (BT-02, bound 2026-12-22): packages/contracts MissionContractSchema verbatim.
export const Mission = o({
  schemaVersion: z.literal(1), id: str.min(1), workspaceId: str.min(1), projectId: str.min(1),
  objective: str.min(1), priority: z.enum(["low", "normal", "high", "critical"]),
  autonomyLevel: num, budgetCapCents: num, 
  status: z.enum(["proposed", "approved", "running", "paused", "completed", "failed", "cancelled"]),
  stopConditions: z.array(str), createdAt: str,
});
export const MissionList = o({ missions: z.array(Mission) });
export const MissionDetail = o({ mission: Mission });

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
