import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { BrandId } from "../revenue-engine/business-registry.js";
import type {
  FinanceBasis,
  FinanceEntryKind,
} from "../revenue-engine/portfolio-finance.js";
import {
  DEFAULT_ROUTING_POLICY,
  type CostClass,
  type RoutingPolicy,
} from "../providers/model-routing.js";

/**
 * TRINITY VENTURES finance & operations (Partition D, directive §§32-39,
 * 41, 43, 46, 48, 50) — deterministic sandbox logic only.
 *
 * ONE LEDGER ONLY: this module creates NO competing ledger. Settled money
 * truth stays in CommerceAndFinancialLedger (commerce/commerce-ledger.ts)
 * with portfolio attribution in PortfolioFinance
 * (revenue-engine/portfolio-finance.ts). Everything here is a pure
 * calculator / classifier / descriptor that FEEDS that existing ledger:
 * the ledger-entry guard classifies candidates and maps eligible actuals
 * onto the existing FinanceEntryKind vocabulary; forecasts, pipeline,
 * unpaid, waitlist, simulated and hypothetical amounts are rejected from
 * the actual ledger by construction.
 *
 * Hard invariants:
 *  - Money is integer minor units; ratios are rounded deterministically.
 *  - Every catalogue price is a configurable range labeled
 *    "proposed_not_verified" — not a tariff, quote, or revenue claim.
 *  - Scenario / mix outputs are labeled hypothetical/illustrative and can
 *    never enter the actual ledger (see classifyLedgerCandidate).
 *  - Attribution never claims causation; unattributed is explicit.
 *  - Profitability recommendations come from actuals only and never
 *    auto-increase spend.
 *  - OmniRoute guard is free-first: unknown cost is NOT free, paid
 *    fallback is off by default, NeoKens needs explicit authorization,
 *    Qwen4 needs a verified flag, budgets default to 0.
 *  - All integrations default disabled; missing credentials break
 *    nothing; outbound/publication default false.
 *  - Emergency halts are persistent state (serialize/restore) and agents
 *    can never override (clear) a halt.
 *  - Business isolation: per-business records never mix; marketing
 *    agents have no access to trading credentials or execution (QUANT
 *    isolation).
 */

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function assertMinor(value: number, field: string): number {
  if (!Number.isInteger(value)) {
    throw new ValidationError(`${field} must be integer minor units`);
  }
  return value;
}

function assertNonNegativeMinor(value: number, field: string): number {
  assertMinor(value, field);
  if (value < 0) throw new ValidationError(`${field} must be >= 0`);
  return value;
}

function assertNonEmpty(value: string, field: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new ValidationError(`${field} is required`);
  return trimmed;
}

/** Deterministic ratio rounding (4 dp); null when denominator is 0. */
function ratio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

/* ------------------------------------------------------------------ */
/* §32-34 Service catalogue                                            */
/* ------------------------------------------------------------------ */

/**
 * Venture brands. TRINITY_AUTOMATE / TRINITY_LABS reuse the existing
 * BrandId vocabulary from business-registry; TRINITY_GROWTH is the
 * Ventures growth brand (not yet a registry BrandId).
 */
export type VentureBrand = "TRINITY_GROWTH" | Extract<BrandId, "TRINITY_AUTOMATE" | "TRINITY_LABS">;

export type VentureServiceCategory =
  | "business_intelligence"
  | "seo"
  | "acquisition"
  | "product"
  | "recurring";

export type PriceStatus = "proposed_not_verified";

export interface VentureService {
  id: string;
  name: string;
  brand: VentureBrand;
  category: VentureServiceCategory;
  deliveryModel: "one_time" | "monthly_recurring" | "project" | "usage_based";
  /** Configurable proposed range in minor units. NOT a verified tariff. */
  priceRangeMinor: { min: number; max: number; currency: "USD" };
  priceStatus: PriceStatus;
  priceConfigurable: true;
  /** True when delivery depends on an upstream (third-party) component. */
  upstreamPowered: boolean;
  /** License gate must pass before an upstream-powered service is sold/run. */
  licenseGateRequired: boolean;
  description: string;
}

function service(
  s: Omit<VentureService, "priceStatus" | "priceConfigurable" | "licenseGateRequired">,
): VentureService {
  return {
    ...s,
    priceStatus: "proposed_not_verified",
    priceConfigurable: true,
    licenseGateRequired: s.upstreamPowered,
  };
}

/**
 * Proposed catalogue. Prices are directive-proposed ranges only
 * (proposed_not_verified): configurable, never presented as market rates,
 * quotes, or expected revenue.
 */
export const VENTURE_SERVICES: readonly VentureService[] = [
  // Business intelligence — Trinity Growth
  service({ id: "growth-market-intelligence-report", name: "Market & Competitor Intelligence Report", brand: "TRINITY_GROWTH", category: "business_intelligence", deliveryModel: "one_time", priceRangeMinor: { min: 49_900, max: 249_900, currency: "USD" }, upstreamPowered: true, description: "Structured market, competitor and offer intelligence brief for one business." }),
  service({ id: "growth-business-diagnostic", name: "Business Growth Diagnostic", brand: "TRINITY_GROWTH", category: "business_intelligence", deliveryModel: "one_time", priceRangeMinor: { min: 29_900, max: 149_900, currency: "USD" }, upstreamPowered: false, description: "Funnel, offer and channel diagnostic with prioritized findings." }),
  service({ id: "growth-kpi-dashboard-setup", name: "KPI Dashboard Setup", brand: "TRINITY_GROWTH", category: "business_intelligence", deliveryModel: "project", priceRangeMinor: { min: 49_900, max: 199_900, currency: "USD" }, upstreamPowered: true, description: "Commercial KPI dashboard wired to the client's own data sources." }),
  // SEO — Trinity Growth
  service({ id: "growth-seo-audit", name: "Technical & Content SEO Audit", brand: "TRINITY_GROWTH", category: "seo", deliveryModel: "one_time", priceRangeMinor: { min: 39_900, max: 199_900, currency: "USD" }, upstreamPowered: true, description: "Crawl, indexation, content and authority audit with fix list." }),
  service({ id: "growth-seo-content-engine", name: "SEO Content Engine (monthly)", brand: "TRINITY_GROWTH", category: "seo", deliveryModel: "monthly_recurring", priceRangeMinor: { min: 99_900, max: 499_900, currency: "USD" }, upstreamPowered: true, description: "Monthly researched content production; publication only with client approval." }),
  service({ id: "growth-local-seo", name: "Local SEO & Presence Setup", brand: "TRINITY_GROWTH", category: "seo", deliveryModel: "project", priceRangeMinor: { min: 29_900, max: 129_900, currency: "USD" }, upstreamPowered: false, description: "Local listings, reviews process and location-page foundations." }),
  // Acquisition — Trinity Growth
  service({ id: "growth-acquisition-funnel", name: "Acquisition Funnel Build", brand: "TRINITY_GROWTH", category: "acquisition", deliveryModel: "project", priceRangeMinor: { min: 99_900, max: 599_900, currency: "USD" }, upstreamPowered: true, description: "Landing, lead capture and consented follow-up funnel; no outbound without consent." }),
  service({ id: "growth-paid-media-management", name: "Paid Media Management (monthly)", brand: "TRINITY_GROWTH", category: "acquisition", deliveryModel: "monthly_recurring", priceRangeMinor: { min: 99_900, max: 599_900, currency: "USD" }, upstreamPowered: true, description: "Campaign management on client-owned ad accounts; ad spend is the client's, never auto-increased." }),
  service({ id: "growth-conversion-optimization", name: "Conversion Rate Optimization Sprint", brand: "TRINITY_GROWTH", category: "acquisition", deliveryModel: "project", priceRangeMinor: { min: 79_900, max: 399_900, currency: "USD" }, upstreamPowered: false, description: "Experiment design and analysis on the client's existing traffic." }),
  // Product — Trinity Automate / Labs
  service({ id: "automate-workflow-automation", name: "Workflow Automation Package", brand: "TRINITY_AUTOMATE", category: "product", deliveryModel: "project", priceRangeMinor: { min: 99_900, max: 799_900, currency: "USD" }, upstreamPowered: true, description: "Packaged business workflow automation with setup and handover." }),
  service({ id: "automate-ai-assistant", name: "Industry AI Assistant Build", brand: "TRINITY_AUTOMATE", category: "product", deliveryModel: "project", priceRangeMinor: { min: 149_900, max: 999_900, currency: "USD" }, upstreamPowered: true, description: "Vertical AI assistant configured on client-approved data." }),
  service({ id: "labs-micro-saas-build", name: "Micro-SaaS / Internal Tool Build", brand: "TRINITY_LABS", category: "product", deliveryModel: "project", priceRangeMinor: { min: 299_900, max: 1_999_900, currency: "USD" }, upstreamPowered: true, description: "Small subscription tool or internal product build." }),
  service({ id: "labs-product-validation", name: "Product Validation Sprint", brand: "TRINITY_LABS", category: "product", deliveryModel: "one_time", priceRangeMinor: { min: 49_900, max: 249_900, currency: "USD" }, upstreamPowered: false, description: "Demand validation before build: interviews, landing test, waitlist analysis (waitlist is not revenue)." }),
  // Recurring — Trinity Automate / Growth / Labs
  service({ id: "automate-automation-care-plan", name: "Automation Care Plan (monthly)", brand: "TRINITY_AUTOMATE", category: "recurring", deliveryModel: "monthly_recurring", priceRangeMinor: { min: 29_900, max: 199_900, currency: "USD" }, upstreamPowered: true, description: "Monitoring, fixes and small improvements for delivered automations." }),
  service({ id: "growth-growth-retainer", name: "Growth Retainer (monthly)", brand: "TRINITY_GROWTH", category: "recurring", deliveryModel: "monthly_recurring", priceRangeMinor: { min: 149_900, max: 999_900, currency: "USD" }, upstreamPowered: false, description: "Ongoing growth strategy and execution capacity, owner-approved scope." }),
  service({ id: "labs-hosted-tool-subscription", name: "Hosted Tool Subscription (monthly)", brand: "TRINITY_LABS", category: "recurring", deliveryModel: "monthly_recurring", priceRangeMinor: { min: 1_900, max: 49_900, currency: "USD" }, upstreamPowered: true, description: "Per-seat/monthly access to a Trinity Labs hosted tool." }),
];

export function listVentureServices(filter?: {
  brand?: VentureBrand;
  category?: VentureServiceCategory;
}): VentureService[] {
  return VENTURE_SERVICES.filter(
    (s) =>
      (filter?.brand === undefined || s.brand === filter.brand) &&
      (filter?.category === undefined || s.category === filter.category),
  ).map((s) => ({ ...s, priceRangeMinor: { ...s.priceRangeMinor } }));
}

export function getVentureService(id: string): VentureService {
  const found = VENTURE_SERVICES.find((s) => s.id === id);
  if (!found) throw new ValidationError(`Unknown venture service: ${id}`);
  return { ...found, priceRangeMinor: { ...found.priceRangeMinor } };
}

/** Owner-configured price range override; status stays proposed_not_verified. */
export function configureServicePrice(
  serviceId: string,
  range: { minMinor: number; maxMinor: number },
): VentureService {
  const base = getVentureService(serviceId);
  assertNonNegativeMinor(range.minMinor, "minMinor");
  assertNonNegativeMinor(range.maxMinor, "maxMinor");
  if (range.maxMinor < range.minMinor) {
    throw new ValidationError("maxMinor must be >= minMinor");
  }
  return {
    ...base,
    priceRangeMinor: { min: range.minMinor, max: range.maxMinor, currency: "USD" },
    priceStatus: "proposed_not_verified",
  };
}

export type UpstreamLicenseState =
  | "not_applicable"
  | "verified_permissive"
  | "verified_copyleft_reviewed"
  | "unverified"
  | "prohibited";

export interface ServiceLicenseGateResult {
  serviceId: string;
  allowed: boolean;
  gateRequired: boolean;
  reasons: string[];
}

/**
 * License gate: an upstream-powered service may not be sold or run until
 * the upstream license is verified (permissive, or copyleft reviewed with
 * obligations accepted). Unverified/prohibited fails closed.
 */
export function evaluateServiceLicenseGate(
  serviceId: string,
  licenseState: UpstreamLicenseState,
): ServiceLicenseGateResult {
  const svc = getVentureService(serviceId);
  if (!svc.upstreamPowered) {
    return { serviceId, allowed: true, gateRequired: false, reasons: ["service is not upstream-powered; no license gate"] };
  }
  if (licenseState === "verified_permissive" || licenseState === "verified_copyleft_reviewed") {
    return { serviceId, allowed: true, gateRequired: true, reasons: [`upstream license ${licenseState}; gate passed`] };
  }
  return {
    serviceId,
    allowed: false,
    gateRequired: true,
    reasons: [
      `upstream-powered service blocked: license state "${licenseState}" is not verified`,
      "audit the upstream license (and AGPL/FSL obligations where applicable) before selling or running this service",
    ],
  };
}

/* ------------------------------------------------------------------ */
/* §35-36 Pricing & profitability calculators (pure, minor units)      */
/* ------------------------------------------------------------------ */

export interface MarginResult {
  revenueMinor: number;
  grossProfitMinor: number;
  /** (revenue - COGS) / revenue; null when revenue is 0. */
  grossMarginRatio: number | null;
  contributionMinor: number;
  /** (revenue - COGS - variable costs) / revenue; null when revenue is 0. */
  contributionMarginRatio: number | null;
  netMinor: number;
  netMarginRatio: number | null;
}

export function calculateMargins(input: {
  revenueMinor: number;
  cogsMinor: number;
  variableCostsMinor?: number;
  fixedCostsMinor?: number;
}): MarginResult {
  const revenue = assertNonNegativeMinor(input.revenueMinor, "revenueMinor");
  const cogs = assertNonNegativeMinor(input.cogsMinor, "cogsMinor");
  const variable = assertNonNegativeMinor(input.variableCostsMinor ?? 0, "variableCostsMinor");
  const fixed = assertNonNegativeMinor(input.fixedCostsMinor ?? 0, "fixedCostsMinor");
  const gross = revenue - cogs;
  const contribution = gross - variable;
  const net = contribution - fixed;
  return {
    revenueMinor: revenue,
    grossProfitMinor: gross,
    grossMarginRatio: ratio(gross, revenue),
    contributionMinor: contribution,
    contributionMarginRatio: ratio(contribution, revenue),
    netMinor: net,
    netMarginRatio: ratio(net, revenue),
  };
}

export interface BreakEvenResult {
  /** Units needed to cover fixed costs; null when contribution <= 0. */
  breakEvenUnits: number | null;
  breakEvenRevenueMinor: number | null;
  contributionPerUnitMinor: number;
  reachable: boolean;
  reason: string;
}

export function calculateBreakEven(input: {
  pricePerUnitMinor: number;
  variableCostPerUnitMinor: number;
  fixedCostsMinor: number;
}): BreakEvenResult {
  const price = assertNonNegativeMinor(input.pricePerUnitMinor, "pricePerUnitMinor");
  const variable = assertNonNegativeMinor(input.variableCostPerUnitMinor, "variableCostPerUnitMinor");
  const fixed = assertNonNegativeMinor(input.fixedCostsMinor, "fixedCostsMinor");
  const contribution = price - variable;
  if (contribution <= 0) {
    return {
      breakEvenUnits: null,
      breakEvenRevenueMinor: null,
      contributionPerUnitMinor: contribution,
      reachable: false,
      reason: "contribution per unit <= 0: break-even is unreachable at this price/cost",
    };
  }
  const units = Math.ceil(fixed / contribution);
  return {
    breakEvenUnits: units,
    breakEvenRevenueMinor: units * price,
    contributionPerUnitMinor: contribution,
    reachable: true,
    reason: "fixed costs / contribution per unit, rounded up to whole units",
  };
}

export interface CacResult {
  /** Minor units per acquired customer; null when no customers acquired. */
  cacMinor: number | null;
  customersAcquired: number;
  acquisitionSpendMinor: number;
}

export function calculateCac(input: {
  acquisitionSpendMinor: number;
  customersAcquired: number;
}): CacResult {
  const spend = assertNonNegativeMinor(input.acquisitionSpendMinor, "acquisitionSpendMinor");
  if (!Number.isInteger(input.customersAcquired) || input.customersAcquired < 0) {
    throw new ValidationError("customersAcquired must be a non-negative integer");
  }
  return {
    cacMinor: input.customersAcquired === 0 ? null : Math.round(spend / input.customersAcquired),
    customersAcquired: input.customersAcquired,
    acquisitionSpendMinor: spend,
  };
}

export interface PaybackResult {
  /** Months to recover CAC from monthly contribution; null if never. */
  paybackMonths: number | null;
  reason: string;
}

export function calculatePayback(input: {
  cacMinor: number;
  monthlyContributionPerCustomerMinor: number;
}): PaybackResult {
  const cac = assertNonNegativeMinor(input.cacMinor, "cacMinor");
  assertMinor(input.monthlyContributionPerCustomerMinor, "monthlyContributionPerCustomerMinor");
  if (input.monthlyContributionPerCustomerMinor <= 0) {
    return { paybackMonths: null, reason: "monthly contribution <= 0: CAC is never paid back" };
  }
  return {
    paybackMonths: Math.round((cac / input.monthlyContributionPerCustomerMinor) * 100) / 100,
    reason: "CAC / monthly contribution per customer",
  };
}

export interface RetentionResult {
  startingCustomers: number;
  retainedCustomers: number;
  /** retained / starting; null when starting is 0. */
  retentionRatio: number | null;
  /** 1 - retention; null when starting is 0. */
  churnRatio: number | null;
}

export function calculateRetention(input: {
  startingCustomers: number;
  retainedCustomers: number;
}): RetentionResult {
  for (const [field, value] of [
    ["startingCustomers", input.startingCustomers],
    ["retainedCustomers", input.retainedCustomers],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new ValidationError(`${field} must be a non-negative integer`);
    }
  }
  if (input.retainedCustomers > input.startingCustomers) {
    throw new ValidationError("retainedCustomers cannot exceed startingCustomers");
  }
  const retention = ratio(input.retainedCustomers, input.startingCustomers);
  return {
    startingCustomers: input.startingCustomers,
    retainedCustomers: input.retainedCustomers,
    retentionRatio: retention,
    churnRatio: retention === null ? null : Math.round((1 - retention) * 10_000) / 10_000,
  };
}

/** Simple LTV from monthly contribution and churn; null when churn is 0/unknown. */
export function calculateLtvMinor(input: {
  monthlyContributionPerCustomerMinor: number;
  monthlyChurnRatio: number;
}): number | null {
  assertMinor(input.monthlyContributionPerCustomerMinor, "monthlyContributionPerCustomerMinor");
  if (!(input.monthlyChurnRatio > 0) || input.monthlyChurnRatio > 1) return null;
  return Math.round(input.monthlyContributionPerCustomerMinor / input.monthlyChurnRatio);
}

/* ------------------------------------------------------------------ */
/* §36 Scenario engine + illustrative mix (hypothetical, labeled)      */
/* ------------------------------------------------------------------ */

export type ScenarioName = "conservative" | "base" | "optimistic";

export interface ScenarioAssumptions {
  clients: number;
  pricePerClientMonthlyMinor: number;
  /** 0..1 monthly churn applied to the client base. */
  monthlyChurnRatio: number;
  variableCostPerClientMonthlyMinor: number;
  fixedCostsMonthlyMinor: number;
  months: number;
}

export interface ScenarioResult {
  scenario: ScenarioName;
  /** Always true: scenarios are hypothetical, never actuals or forecasts of record. */
  hypothetical: true;
  basis: "hypothetical";
  label: "hypothetical_scenario_not_revenue";
  assumptions: ScenarioAssumptions;
  projectedRevenueMinor: number;
  projectedContributionMinor: number;
  projectedNetMinor: number;
  endingClients: number;
}

const SCENARIO_MULTIPLIERS: Record<
  ScenarioName,
  { clients: number; price: number; churn: number; variableCost: number }
> = {
  conservative: { clients: 0.6, price: 0.9, churn: 1.5, variableCost: 1.15 },
  base: { clients: 1, price: 1, churn: 1, variableCost: 1 },
  optimistic: { clients: 1.6, price: 1.1, churn: 0.7, variableCost: 0.9 },
};

function runScenario(name: ScenarioName, base: ScenarioAssumptions): ScenarioResult {
  const m = SCENARIO_MULTIPLIERS[name];
  const assumptions: ScenarioAssumptions = {
    clients: Math.max(0, Math.round(base.clients * m.clients)),
    pricePerClientMonthlyMinor: Math.round(base.pricePerClientMonthlyMinor * m.price),
    monthlyChurnRatio: Math.min(1, Math.round(base.monthlyChurnRatio * m.churn * 10_000) / 10_000),
    variableCostPerClientMonthlyMinor: Math.round(base.variableCostPerClientMonthlyMinor * m.variableCost),
    fixedCostsMonthlyMinor: base.fixedCostsMonthlyMinor,
    months: base.months,
  };
  let clients = assumptions.clients;
  let revenue = 0;
  let contribution = 0;
  for (let month = 0; month < assumptions.months; month += 1) {
    const monthRevenue = Math.round(clients * assumptions.pricePerClientMonthlyMinor);
    const monthVariable = Math.round(clients * assumptions.variableCostPerClientMonthlyMinor);
    revenue += monthRevenue;
    contribution += monthRevenue - monthVariable;
    clients = clients * (1 - assumptions.monthlyChurnRatio);
  }
  return {
    scenario: name,
    hypothetical: true,
    basis: "hypothetical",
    label: "hypothetical_scenario_not_revenue",
    assumptions,
    projectedRevenueMinor: revenue,
    projectedContributionMinor: contribution,
    projectedNetMinor: contribution - assumptions.fixedCostsMonthlyMinor * assumptions.months,
    endingClients: Math.round(clients * 100) / 100,
  };
}

/**
 * Conservative/base/optimistic scenario engine. Every output is labeled
 * hypothetical with its assumptions echoed; none of it may enter the
 * actual ledger (the guard rejects basis "hypothetical").
 */
export function runScenarioEngine(base: ScenarioAssumptions): ScenarioResult[] {
  if (!Number.isInteger(base.clients) || base.clients < 0) {
    throw new ValidationError("clients must be a non-negative integer");
  }
  assertNonNegativeMinor(base.pricePerClientMonthlyMinor, "pricePerClientMonthlyMinor");
  assertNonNegativeMinor(base.variableCostPerClientMonthlyMinor, "variableCostPerClientMonthlyMinor");
  assertNonNegativeMinor(base.fixedCostsMonthlyMinor, "fixedCostsMonthlyMinor");
  if (!(base.monthlyChurnRatio >= 0 && base.monthlyChurnRatio <= 1)) {
    throw new ValidationError("monthlyChurnRatio must be between 0 and 1");
  }
  if (!Number.isInteger(base.months) || base.months < 1 || base.months > 60) {
    throw new ValidationError("months must be an integer between 1 and 60");
  }
  return (["conservative", "base", "optimistic"] as const).map((name) => runScenario(name, base));
}

export interface IllustrativeMixLine {
  serviceId: string;
  /** Share of clients/revenue mix, 0..1; shares must sum to ~1. */
  shareRatio: number;
  priceMinor: number;
  variableCostMinor: number;
}

export interface IllustrativeMixResult {
  hypothetical: true;
  basis: "hypothetical";
  label: "illustrative_mix_not_revenue";
  totalClients: number;
  weightedPriceMinor: number;
  weightedContributionMinor: number;
  projectedRevenueMinor: number;
  projectedContributionMinor: number;
  lines: Array<{ serviceId: string; clients: number; revenueMinor: number; contributionMinor: number }>;
}

/** Illustrative service-mix calculation; hypothetical by construction. */
export function calculateIllustrativeMix(input: {
  totalClients: number;
  lines: IllustrativeMixLine[];
}): IllustrativeMixResult {
  if (!Number.isInteger(input.totalClients) || input.totalClients < 0) {
    throw new ValidationError("totalClients must be a non-negative integer");
  }
  if (input.lines.length === 0) throw new ValidationError("lines must not be empty");
  const shareSum = input.lines.reduce((s, l) => s + l.shareRatio, 0);
  if (Math.abs(shareSum - 1) > 0.001) {
    throw new ValidationError(`shareRatio values must sum to 1 (got ${shareSum})`);
  }
  const lines = input.lines.map((line) => {
    getVentureService(line.serviceId); // validates the service exists
    assertNonNegativeMinor(line.priceMinor, "priceMinor");
    assertNonNegativeMinor(line.variableCostMinor, "variableCostMinor");
    const clients = Math.round(input.totalClients * line.shareRatio * 100) / 100;
    return {
      serviceId: line.serviceId,
      clients,
      revenueMinor: Math.round(clients * line.priceMinor),
      contributionMinor: Math.round(clients * (line.priceMinor - line.variableCostMinor)),
    };
  });
  const weightedPrice = input.lines.reduce((s, l) => s + l.shareRatio * l.priceMinor, 0);
  const weightedContribution = input.lines.reduce(
    (s, l) => s + l.shareRatio * (l.priceMinor - l.variableCostMinor),
    0,
  );
  return {
    hypothetical: true,
    basis: "hypothetical",
    label: "illustrative_mix_not_revenue",
    totalClients: input.totalClients,
    weightedPriceMinor: Math.round(weightedPrice),
    weightedContributionMinor: Math.round(weightedContribution),
    projectedRevenueMinor: lines.reduce((s, l) => s + l.revenueMinor, 0),
    projectedContributionMinor: lines.reduce((s, l) => s + l.contributionMinor, 0),
    lines,
  };
}

/* ------------------------------------------------------------------ */
/* §37 Revenue attribution (no causation claim)                        */
/* ------------------------------------------------------------------ */

export const ATTRIBUTION_CHANNELS = [
  "organic_search",
  "paid_search",
  "social_organic",
  "social_paid",
  "email_consented",
  "referral",
  "partner",
  "direct",
  "marketplace",
  "webinar_event",
  "other",
  "unattributed",
] as const;
export type AttributionChannel = (typeof ATTRIBUTION_CHANNELS)[number];

export interface Touchpoint {
  channel: string;
  occurredAt: string;
  campaignId?: string;
}

export interface AttributionResult {
  model: "first_touch" | "last_touch";
  channel: AttributionChannel;
  attributedRevenueMinor: number;
  /** Attribution is correlation bookkeeping, never a causation claim. */
  causationClaim: false;
  note: string;
}

function normalizeChannel(channel: string): AttributionChannel {
  const normalized = channel.trim().toLowerCase();
  return (ATTRIBUTION_CHANNELS as readonly string[]).includes(normalized)
    ? (normalized as AttributionChannel)
    : "unattributed";
}

/**
 * Attribute settled revenue to a channel by first/last touch. No touches,
 * or an unknown channel, lands explicitly in "unattributed" — never
 * silently assigned to a marketing channel.
 */
export function attributeRevenue(input: {
  revenueMinor: number;
  touchpoints: readonly Touchpoint[];
  model: "first_touch" | "last_touch";
}): AttributionResult {
  const revenue = assertNonNegativeMinor(input.revenueMinor, "revenueMinor");
  const sorted = [...input.touchpoints].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const chosen = input.model === "first_touch" ? sorted[0] : sorted[sorted.length - 1];
  const channel = chosen ? normalizeChannel(chosen.channel) : "unattributed";
  return {
    model: input.model,
    channel,
    attributedRevenueMinor: revenue,
    causationClaim: false,
    note:
      channel === "unattributed"
        ? "no usable touchpoint: revenue is explicitly unattributed"
        : `${input.model} attribution for reporting only; this does not prove the channel caused the revenue`,
  };
}

export function summarizeAttribution(
  results: readonly AttributionResult[],
): Array<{ channel: AttributionChannel; revenueMinor: number; causationClaim: false }> {
  const byChannel = new Map<AttributionChannel, number>();
  for (const r of results) {
    byChannel.set(r.channel, (byChannel.get(r.channel) ?? 0) + r.attributedRevenueMinor);
  }
  return [...byChannel.entries()]
    .map(([channel, revenueMinor]) => ({ channel, revenueMinor, causationClaim: false as const }))
    .sort((a, b) => b.revenueMinor - a.revenueMinor || a.channel.localeCompare(b.channel));
}

/* ------------------------------------------------------------------ */
/* §38 Profitability recommendation (actuals only, no auto spend)      */
/* ------------------------------------------------------------------ */

export type ProfitabilityRecommendation =
  | "continue"
  | "improve"
  | "reprice"
  | "reduce"
  | "expand"
  | "pause"
  | "retire"
  | "insufficient_actuals";

export interface ProfitabilityInput {
  /** Must be "actual": recommendations never run on forecast/hypothetical. */
  basis: FinanceBasis | "hypothetical" | "simulated";
  revenueMinor: number;
  cogsMinor: number;
  variableCostsMinor?: number;
  fixedCostsMinor?: number;
  /** Completed periods of actuals observed. */
  periodsObserved: number;
  /** Revenue trend across observed periods, -1..n (e.g. -0.2 = -20%). */
  revenueTrendRatio?: number;
  churnRatio?: number | null;
}

export interface ProfitabilityResult {
  recommendation: ProfitabilityRecommendation;
  margins: MarginResult;
  reasons: string[];
  /** Always false: recommendations never increase spend automatically. */
  autoSpendIncrease: false;
  requiresOwnerApprovalForSpend: true;
}

export function recommendProfitabilityAction(input: ProfitabilityInput): ProfitabilityResult {
  const margins = calculateMargins(input);
  const base = { margins, autoSpendIncrease: false as const, requiresOwnerApprovalForSpend: true as const };
  if (input.basis !== "actual" || input.periodsObserved < 1) {
    return {
      ...base,
      recommendation: "insufficient_actuals",
      reasons: ["recommendations require at least one period of actuals; forecast/hypothetical/simulated inputs are not evidence"],
    };
  }
  const trend = input.revenueTrendRatio ?? 0;
  const netMargin = margins.netMarginRatio;
  if (input.revenueMinor === 0 && margins.netMinor < 0 && input.periodsObserved >= 3) {
    return { ...base, recommendation: "retire", reasons: ["zero actual revenue with ongoing costs across >=3 periods"] };
  }
  if (input.revenueMinor === 0 && margins.netMinor < 0) {
    return { ...base, recommendation: "pause", reasons: ["zero actual revenue with costs; pause spend until demand is proven"] };
  }
  if (margins.contributionMinor <= 0) {
    return { ...base, recommendation: "reprice", reasons: ["contribution <= 0: price/cost structure loses money on every sale"] };
  }
  if (margins.netMinor < 0 && trend < -0.1) {
    return { ...base, recommendation: "reduce", reasons: ["net negative and revenue declining >10%: reduce cost exposure"] };
  }
  if (margins.netMinor < 0) {
    return { ...base, recommendation: "improve", reasons: ["contribution positive but net negative: improve volume/efficiency before expanding"] };
  }
  if (netMargin !== null && netMargin >= 0.25 && trend >= 0.1 && (input.churnRatio == null || input.churnRatio <= 0.1)) {
    return {
      ...base,
      recommendation: "expand",
      reasons: ["healthy net margin >=25%, growing revenue, controlled churn; expansion still requires explicit owner approval for any spend"],
    };
  }
  if (input.churnRatio != null && input.churnRatio > 0.2) {
    return { ...base, recommendation: "improve", reasons: ["profitable but churn >20%: fix retention before expanding"] };
  }
  return { ...base, recommendation: "continue", reasons: ["profitable actuals without expansion signals; continue and keep measuring"] };
}

/* ------------------------------------------------------------------ */
/* §39 Ledger-entry guard — one ledger, actuals only                   */
/* ------------------------------------------------------------------ */

/**
 * Candidate kinds presented to the existing ledger. Only settled/actual
 * kinds may enter; everything else is classified non-actual and rejected.
 */
export type LedgerCandidateKind =
  | "settled_payment"
  | "payout_received"
  | "royalty_earned_settled"
  | "refund_settled"
  | "chargeback_settled"
  | "fee_charged"
  | "expense_paid"
  | "forecast"
  | "pipeline"
  | "unpaid_invoice"
  | "booked_unpaid"
  | "quoted"
  | "waitlist"
  | "simulated"
  | "hypothetical";

export const NON_ACTUAL_LEDGER_KINDS: readonly LedgerCandidateKind[] = [
  "forecast",
  "pipeline",
  "unpaid_invoice",
  "booked_unpaid",
  "quoted",
  "waitlist",
  "simulated",
  "hypothetical",
];

/** Map eligible actuals onto the EXISTING PortfolioFinance vocabulary. */
const ACTUAL_KIND_MAP: Partial<Record<LedgerCandidateKind, FinanceEntryKind>> = {
  settled_payment: "gross_sale",
  payout_received: "payout_received",
  royalty_earned_settled: "royalty_earned",
  refund_settled: "refund",
  chargeback_settled: "chargeback",
  fee_charged: "payment_fee",
  expense_paid: "operating_expense",
};

export interface LedgerCandidate {
  kind: LedgerCandidateKind;
  basis?: FinanceBasis | "hypothetical" | "simulated" | "pipeline";
  amountMinor: number;
  sourceRef?: string;
}

export interface LedgerClassification {
  classification: "actual_eligible" | "non_actual";
  mayEnterActualLedger: boolean;
  /** Existing-ledger entry kind when eligible; null otherwise. */
  financeEntryKind: FinanceEntryKind | null;
  reasons: string[];
}

export function classifyLedgerCandidate(candidate: LedgerCandidate): LedgerClassification {
  assertMinor(candidate.amountMinor, "amountMinor");
  const reasons: string[] = [];
  if (NON_ACTUAL_LEDGER_KINDS.includes(candidate.kind)) {
    reasons.push(`"${candidate.kind}" is not settled money and can never enter the actual ledger`);
  }
  if (candidate.basis !== undefined && candidate.basis !== "actual") {
    reasons.push(`basis "${candidate.basis}" is not actual`);
  }
  if (reasons.length > 0) {
    return { classification: "non_actual", mayEnterActualLedger: false, financeEntryKind: null, reasons };
  }
  const financeEntryKind = ACTUAL_KIND_MAP[candidate.kind] ?? null;
  if (!financeEntryKind) {
    return {
      classification: "non_actual",
      mayEnterActualLedger: false,
      financeEntryKind: null,
      reasons: [`kind "${candidate.kind}" has no mapping in the existing ledger vocabulary`],
    };
  }
  return {
    classification: "actual_eligible",
    mayEnterActualLedger: true,
    financeEntryKind,
    reasons: ["settled actual; may be recorded in the existing commerce/portfolio ledger"],
  };
}

/**
 * Guard used before feeding the existing ledger. Throws ValidationError
 * for forecast/pipeline/unpaid/waitlist/simulated/hypothetical amounts.
 */
export function assertActualLedgerEntry(candidate: LedgerCandidate): LedgerClassification {
  const result = classifyLedgerCandidate(candidate);
  if (!result.mayEnterActualLedger) {
    throw new ValidationError(`Rejected from actual ledger: ${result.reasons.join("; ")}`, {
      kind: candidate.kind,
      basis: candidate.basis ?? null,
    });
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* §41 Venture registry / portfolio + business & QUANT isolation       */
/* ------------------------------------------------------------------ */

export type VentureStatus = "draft" | "active" | "paused" | "emergency_stopped" | "archived";

/** Portfolio registry entry; distinct from discovery's lifecycle VentureRecord. */
export interface VentureRegistryRecord {
  id: string;
  workspaceId: string;
  /** Owning business; records never mix across businesses. */
  businessId: string;
  name: string;
  brand: VentureBrand;
  status: VentureStatus;
  isolated: true;
  createdAt: string;
}

export interface VentureBusinessRecord {
  id: string;
  ventureId: string;
  businessId: string;
  kind: string;
  summary: string;
  recordedAt: string;
}

export interface VenturePortfolioSnapshot {
  ventures: VentureRegistryRecord[];
  records: VentureBusinessRecord[];
}

/**
 * In-memory venture portfolio registry (snapshot/restore for persistence
 * wiring). This is a registry, not a ledger: money stays in the existing
 * commerce ledger. Every venture and record is bound to exactly one
 * business; cross-business reads/writes are rejected.
 */
export class VenturePortfolioRegistry {
  private readonly ventures = new Map<string, VentureRegistryRecord>();
  private records: VentureBusinessRecord[] = [];

  public registerVenture(input: {
    id: string;
    workspaceId: string;
    businessId: string;
    name: string;
    brand: VentureBrand;
    status?: VentureStatus;
    createdAt?: string;
  }): VentureRegistryRecord {
    const id = assertNonEmpty(input.id, "id");
    if (this.ventures.has(id)) throw new ValidationError(`Venture already registered: ${id}`);
    const venture: VentureRegistryRecord = {
      id,
      workspaceId: assertNonEmpty(input.workspaceId, "workspaceId"),
      businessId: assertNonEmpty(input.businessId, "businessId"),
      name: assertNonEmpty(input.name, "name"),
      brand: input.brand,
      status: input.status ?? "draft",
      isolated: true,
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    this.ventures.set(id, venture);
    return { ...venture };
  }

  public getVenture(id: string): VentureRegistryRecord {
    const venture = this.ventures.get(id);
    if (!venture) throw new ValidationError(`Unknown venture: ${id}`);
    return { ...venture };
  }

  public listVentures(filter?: { businessId?: string; brand?: VentureBrand }): VentureRegistryRecord[] {
    return [...this.ventures.values()]
      .filter(
        (v) =>
          (filter?.businessId === undefined || v.businessId === filter.businessId) &&
          (filter?.brand === undefined || v.brand === filter.brand),
      )
      .map((v) => ({ ...v }));
  }

  /** Per-business record; businessId must match the venture's owner. */
  public addBusinessRecord(input: {
    id: string;
    ventureId: string;
    businessId: string;
    kind: string;
    summary: string;
    recordedAt?: string;
  }): VentureBusinessRecord {
    const venture = this.getVenture(input.ventureId);
    assertBusinessIsolation(venture.businessId, input.businessId);
    const record: VentureBusinessRecord = {
      id: assertNonEmpty(input.id, "id"),
      ventureId: venture.id,
      businessId: venture.businessId,
      kind: assertNonEmpty(input.kind, "kind"),
      summary: assertNonEmpty(input.summary, "summary"),
      recordedAt: input.recordedAt ?? new Date().toISOString(),
    };
    this.records.push(record);
    return { ...record };
  }

  /** Records are only ever listed inside their owning business. */
  public listBusinessRecords(businessId: string, ventureId?: string): VentureBusinessRecord[] {
    return this.records
      .filter((r) => r.businessId === businessId && (ventureId === undefined || r.ventureId === ventureId))
      .map((r) => ({ ...r }));
  }

  public snapshot(): VenturePortfolioSnapshot {
    return {
      ventures: [...this.ventures.values()].map((v) => ({ ...v })),
      records: this.records.map((r) => ({ ...r })),
    };
  }

  public static restore(snapshot: VenturePortfolioSnapshot): VenturePortfolioRegistry {
    const registry = new VenturePortfolioRegistry();
    for (const venture of snapshot.ventures) {
      registry.registerVenture({ ...venture });
    }
    for (const record of snapshot.records) {
      registry.addBusinessRecord({ ...record });
    }
    return registry;
  }
}

/** Business isolation guard: data of one business never enters another. */
export function assertBusinessIsolation(ownerBusinessId: string, requestingBusinessId: string): void {
  if (ownerBusinessId !== requestingBusinessId) {
    throw new ValidationError(
      `Business isolation violation: record belongs to ${ownerBusinessId}, not ${requestingBusinessId}`,
    );
  }
}

export type VentureAgentRole =
  | "owner"
  | "apex_venture_director"
  | "hermes"
  | "nexus"
  | "sentinel"
  | "marketing"
  | "growth"
  | "quant"
  | "finance";

export type VentureResource =
  | "venture_records"
  | "marketing_assets"
  | "campaign_drafts"
  | "finance_reports"
  | "trading_credentials"
  | "trading_execution"
  | "broker_accounts"
  | "client_personal_data";

export interface AgentAccessResult {
  allowed: boolean;
  reasons: string[];
}

const TRADING_RESOURCES: ReadonlySet<VentureResource> = new Set([
  "trading_credentials",
  "trading_execution",
  "broker_accounts",
]);

/**
 * QUANT isolation: marketing/growth (and every non-owner, non-quant role)
 * has NO access to trading credentials, broker accounts or execution.
 * Trading resources are owner/quant only, and even quant stays paper-only
 * until separately certified (enforced in the quant module, not here).
 */
export function evaluateAgentAccess(input: {
  role: VentureAgentRole;
  resource: VentureResource;
}): AgentAccessResult {
  if (TRADING_RESOURCES.has(input.resource)) {
    if (input.role === "owner" || input.role === "quant") {
      return { allowed: true, reasons: [`${input.role} may access ${input.resource} under quant controls`] };
    }
    return {
      allowed: false,
      reasons: [
        `QUANT isolation: role "${input.role}" has no access to ${input.resource}`,
        "marketing/growth agents never receive trading credentials or execution rights",
      ],
    };
  }
  if (input.resource === "client_personal_data" && input.role !== "owner") {
    return { allowed: false, reasons: ["client personal data is owner-only in Ventures sandbox logic"] };
  }
  return { allowed: true, reasons: [`${input.role} may access ${input.resource} within its business isolation`] };
}

/* ------------------------------------------------------------------ */
/* §43 APEX Venture Director / HERMES / NEXUS / SENTINEL descriptors   */
/* ------------------------------------------------------------------ */

export interface VentureRoleDescriptor {
  id: "APEX_VENTURE_DIRECTOR" | "HERMES" | "NEXUS" | "SENTINEL";
  title: string;
  responsibilities: readonly string[];
  mayNot: readonly string[];
  authority: string;
}

export const VENTURE_ROLE_DESCRIPTORS: readonly VentureRoleDescriptor[] = [
  {
    id: "APEX_VENTURE_DIRECTOR",
    title: "APEX Venture Director",
    responsibilities: [
      "Own venture portfolio strategy, prioritization and go/no-go recommendations",
      "Approve service catalogue, pricing ranges and expansion proposals for owner decision",
      "Reconcile venture work with APEX ONE so businesses stay separate and unduplicated",
    ],
    mayNot: [
      "Spend money, activate advertising or publish without specific owner authorization",
      "Override emergency halts or SENTINEL blocks",
      "Present forecasts, pipeline or hypothetical scenarios as revenue",
    ],
    authority: "Recommends and coordinates; owner authorizes spend, publication and external commitments",
  },
  {
    id: "HERMES",
    title: "HERMES (reasoning & specialist execution)",
    responsibilities: [
      "Run governed reasoning sessions and specialist analysis for venture tasks",
      "Produce drafts, diagnostics and calculations with evidence and assumptions stated",
      "Route model work through the OmniRoute free-first budget guard",
    ],
    mayNot: [
      "Consume NeoKens or paid inference without explicit authorization",
      "Access trading credentials or execute trades",
      "Send outbound messages or publish content autonomously",
    ],
    authority: "Executes analysis/drafting inside assigned scope and budgets only",
  },
  {
    id: "NEXUS",
    title: "NEXUS (mission orchestration)",
    responsibilities: [
      "Durable mission orchestration: task state, dependencies, leases and recovery",
      "Schedule venture intelligence jobs (daily/weekly/monthly) as definitions",
      "Enforce emergency-control state before dispatching work",
    ],
    mayNot: [
      "Create external campaigns or new businesses automatically",
      "Override emergency halts or budget guards to keep a mission running",
      "Mix records across businesses",
    ],
    authority: "Orchestrates approved work; creates no external commitments by itself",
  },
  {
    id: "SENTINEL",
    title: "SENTINEL (independent verification)",
    responsibilities: [
      "Independently verify evidence, licenses, ledger classification and claims",
      "Run the verification checklist and block on any mandatory failure",
      "Audit that hypothetical/simulated amounts never enter the actual ledger",
    ],
    mayNot: [
      "Approve its own work or waive mandatory checklist items",
      "Clear emergency halts set by the owner",
      "Certify live/production readiness from sandbox evidence",
    ],
    authority: "Blocks release/spend/publication claims until mandatory checks pass; owner decides",
  },
];

export interface SentinelChecklistItem {
  id: string;
  description: string;
  mandatory: boolean;
}

export const SENTINEL_CHECKLIST: readonly SentinelChecklistItem[] = [
  { id: "actuals_only_ledger", description: "Only settled actuals entered the existing ledger; forecast/pipeline/unpaid/waitlist/simulated/hypothetical rejected", mandatory: true },
  { id: "license_gate", description: "Upstream-powered services passed the license gate (AGPL/FSL obligations reviewed)", mandatory: true },
  { id: "business_isolation", description: "Records, budgets and data stayed inside their owning business", mandatory: true },
  { id: "quant_isolation", description: "Marketing/growth agents had no trading credential or execution access", mandatory: true },
  { id: "budget_guard", description: "OmniRoute free-first guard respected; no silent paid/NeoKens consumption; budgets not exceeded", mandatory: true },
  { id: "no_unauthorized_spend", description: "No spend, advertising or charges without specific owner authorization", mandatory: true },
  { id: "no_unauthorized_publication", description: "No publication or outbound communication without consent and owner authorization", mandatory: true },
  { id: "claims_labeled", description: "Prices labeled proposed_not_verified; scenarios labeled hypothetical; attribution makes no causation claim", mandatory: true },
  { id: "emergency_controls_respected", description: "No active emergency halt was overridden by any agent", mandatory: true },
  { id: "evidence_attached", description: "Evidence/references attached for every verified claim", mandatory: false },
  { id: "assumptions_documented", description: "Scenario and pricing assumptions documented", mandatory: false },
];

export interface SentinelEvaluation {
  verdict: "pass" | "blocked";
  blocked: boolean;
  mandatoryFailures: string[];
  missingMandatory: string[];
  warnings: string[];
}

/** SENTINEL evaluator: each mandatory failure or missing mandatory item blocks. */
export function evaluateSentinelChecklist(
  results: Readonly<Record<string, "pass" | "fail" | "not_applicable">>,
): SentinelEvaluation {
  const mandatoryFailures: string[] = [];
  const missingMandatory: string[] = [];
  const warnings: string[] = [];
  for (const item of SENTINEL_CHECKLIST) {
    const result = results[item.id];
    if (item.mandatory) {
      if (result === undefined) missingMandatory.push(item.id);
      else if (result === "fail") mandatoryFailures.push(item.id);
    } else if (result === "fail") {
      warnings.push(item.id);
    }
  }
  const blocked = mandatoryFailures.length > 0 || missingMandatory.length > 0;
  return {
    verdict: blocked ? "blocked" : "pass",
    blocked,
    mandatoryFailures,
    missingMandatory,
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* §46 OmniRoute budget guard (free-first, per business/project)       */
/* ------------------------------------------------------------------ */

export interface OmniRouteBudgetInput {
  costClass: CostClass;
  /** null = unknown cost. Unknown is NOT free. */
  estimatedCostCents: number | null;
  businessId: string;
  projectId: string;
  /** Per-business budget cap in minor units. Default 0 = no paid spend. */
  businessBudgetMinor?: number;
  /** Per-project budget cap in minor units. Default 0 = no paid spend. */
  projectBudgetMinor?: number;
  spentBusinessMinor?: number;
  spentProjectMinor?: number;
  policy?: RoutingPolicy;
  /** NeoKens consumed only when explicitly authorized for this call. */
  neokensExplicitlyAuthorized?: boolean;
  isQwen4?: boolean;
  /** Qwen4 usable only when its verified flag is set. */
  qwen4Verified?: boolean;
}

export interface OmniRouteBudgetDecision {
  allowed: boolean;
  action: "proceed" | "queue" | "notify_owner" | "queue_and_notify" | "blocked";
  reasons: string[];
  remainingBusinessBudgetMinor: number;
  remainingProjectBudgetMinor: number;
}

/**
 * Budget guard in front of OmniRoute (complements model-routing.ts, which
 * owns candidate selection). Free-first; unknown cost != free; paid
 * fallback off unless policy explicitly enables it; NeoKens explicit
 * only; Qwen4 only if verified; per-business/project budgets default 0.
 */
export function evaluateOmniRouteBudget(input: OmniRouteBudgetInput): OmniRouteBudgetDecision {
  assertNonEmpty(input.businessId, "businessId");
  assertNonEmpty(input.projectId, "projectId");
  const policy = input.policy ?? DEFAULT_ROUTING_POLICY;
  const businessBudget = assertNonNegativeMinor(input.businessBudgetMinor ?? 0, "businessBudgetMinor");
  const projectBudget = assertNonNegativeMinor(input.projectBudgetMinor ?? 0, "projectBudgetMinor");
  const spentBusiness = assertNonNegativeMinor(input.spentBusinessMinor ?? 0, "spentBusinessMinor");
  const spentProject = assertNonNegativeMinor(input.spentProjectMinor ?? 0, "spentProjectMinor");
  const remainingBusiness = businessBudget - spentBusiness;
  const remainingProject = projectBudget - spentProject;
  const finish = (
    allowed: boolean,
    action: OmniRouteBudgetDecision["action"],
    reasons: string[],
  ): OmniRouteBudgetDecision => ({
    allowed,
    action,
    reasons,
    remainingBusinessBudgetMinor: remainingBusiness,
    remainingProjectBudgetMinor: remainingProject,
  });

  if (input.isQwen4 && !input.qwen4Verified) {
    return finish(false, "blocked", ["Qwen4 blocked: verified flag is not set; no silent substitution"]);
  }
  if (input.costClass === "unknown" || input.estimatedCostCents === null) {
    return finish(false, "blocked", ["unknown cost is not free: route blocked until cost is verified"]);
  }
  assertNonNegativeMinor(input.estimatedCostCents, "estimatedCostCents");
  const cost = input.estimatedCostCents;

  if (cost === 0 && (input.costClass === "verified_free" || input.costClass === "self_hosted" || input.costClass === "included")) {
    return finish(true, "proceed", [`free-first route (${input.costClass}) within policy`]);
  }
  if (input.costClass === "neokens") {
    const authorized = input.neokensExplicitlyAuthorized === true && policy.neokensExplicitlyAuthorized;
    if (!authorized) {
      return finish(false, "notify_owner", ["NeoKens blocked: explicit authorization required; never consumed silently"]);
    }
  } else if (!policy.paidFallbackEnabled) {
    return finish(false, "queue_and_notify", ["paid fallback is off by default: queue/notify, never silent spend"]);
  }
  if (cost > remainingBusiness) {
    return finish(false, "queue_and_notify", [`per-business budget exceeded (remaining ${remainingBusiness} minor, cost ${cost})`]);
  }
  if (cost > remainingProject) {
    return finish(false, "queue_and_notify", [`per-project budget exceeded (remaining ${remainingProject} minor, cost ${cost})`]);
  }
  return finish(true, "proceed", ["paid/NeoKens route explicitly authorized and within business+project budgets"]);
}

/* ------------------------------------------------------------------ */
/* §50 Scheduled intelligence definitions (no auto external action)    */
/* ------------------------------------------------------------------ */

export type IntelligenceCadence = "daily" | "weekly" | "monthly";

export interface ScheduledIntelligenceDefinition {
  id: string;
  cadence: IntelligenceCadence;
  title: string;
  description: string;
  /** Always false: schedules never create external campaigns. */
  autoExternalCampaign: false;
  /** Always false: schedules never create businesses. */
  autoBusinessCreation: false;
  requiresOwnerApprovalForExternalAction: true;
  outputs: readonly string[];
}

function schedule(
  s: Omit<ScheduledIntelligenceDefinition, "autoExternalCampaign" | "autoBusinessCreation" | "requiresOwnerApprovalForExternalAction">,
): ScheduledIntelligenceDefinition {
  return { ...s, autoExternalCampaign: false, autoBusinessCreation: false, requiresOwnerApprovalForExternalAction: true };
}

export const SCHEDULED_INTELLIGENCE: readonly ScheduledIntelligenceDefinition[] = [
  schedule({ id: "daily-venture-pulse", cadence: "daily", title: "Daily venture pulse", description: "Actuals-only revenue/cost pulse per business from the existing ledger; anomalies flagged.", outputs: ["per-business actuals summary", "anomaly flags"] }),
  schedule({ id: "daily-budget-guard-report", cadence: "daily", title: "Daily OmniRoute budget report", description: "Free vs paid/NeoKens usage per business/project against budgets (default 0).", outputs: ["budget usage report"] }),
  schedule({ id: "weekly-market-intelligence", cadence: "weekly", title: "Weekly market intelligence", description: "Competitor/market changes relevant to active ventures; draft brief only.", outputs: ["market brief draft"] }),
  schedule({ id: "weekly-profitability-review", cadence: "weekly", title: "Weekly profitability review", description: "Margin/CAC/payback/churn from actuals with continue/improve/reprice/reduce/expand/pause/retire recommendations.", outputs: ["profitability recommendations"] }),
  schedule({ id: "weekly-sentinel-audit", cadence: "weekly", title: "Weekly SENTINEL audit", description: "Checklist evaluation over the week's venture activity; mandatory failures block.", outputs: ["sentinel verdict"] }),
  schedule({ id: "monthly-portfolio-review", cadence: "monthly", title: "Monthly portfolio review", description: "Portfolio P&L by business/brand from actuals, attribution summary (no causation claim), scenario refresh labeled hypothetical.", outputs: ["portfolio report", "attribution summary", "hypothetical scenarios"] }),
  schedule({ id: "monthly-catalogue-pricing-review", cadence: "monthly", title: "Monthly catalogue & pricing review", description: "Review proposed_not_verified price ranges against actual delivery costs; owner decides changes.", outputs: ["pricing review draft"] }),
];

export function listScheduledIntelligence(
  cadence?: IntelligenceCadence,
): ScheduledIntelligenceDefinition[] {
  return SCHEDULED_INTELLIGENCE.filter((s) => cadence === undefined || s.cadence === cadence).map(
    (s) => ({ ...s, outputs: [...s.outputs] }),
  );
}

/* ------------------------------------------------------------------ */
/* §48 Environment config parser (disabled-by-default, fail-safe)      */
/* ------------------------------------------------------------------ */

/**
 * §48 variables. Every integration defaults disabled, budgets default 0,
 * outbound/publication default false. Missing credentials break nothing:
 * the parser only reports presence booleans and never echoes values.
 */
export const VENTURES_ENV_VARS = [
  "TRINITY_VENTURES_ENABLED",
  "TRINITY_VENTURES_OWNER_AUTHORIZED",
  "OMNIROUTE_ENABLED",
  "OMNIROUTE_PAID_FALLBACK_ENABLED",
  "OMNIROUTE_NEOKENS_ENABLED",
  "QWEN4_VERIFIED",
  "VENTURES_DAILY_BUDGET_MINOR",
  "VENTURES_MONTHLY_BUDGET_MINOR",
  "VENTURES_BUSINESS_BUDGET_MINOR",
  "VENTURES_PROJECT_BUDGET_MINOR",
  "VENTURES_OUTBOUND_ENABLED",
  "VENTURES_PUBLICATION_ENABLED",
  "VENTURES_GHL_ENABLED",
  "VENTURES_META_ENABLED",
  "VENTURES_GOOGLE_ENABLED",
  "VENTURES_STRIPE_ENABLED",
  "VENTURES_N8N_ENABLED",
  "VENTURES_SUPABASE_ENABLED",
  "VENTURES_GHL_API_KEY",
  "VENTURES_META_ACCESS_TOKEN",
  "VENTURES_GOOGLE_CREDENTIALS",
  "VENTURES_STRIPE_SECRET_KEY",
  "VENTURES_N8N_WEBHOOK_SECRET",
  "VENTURES_SUPABASE_SERVICE_KEY",
] as const;

export interface VenturesEnvConfig {
  venturesEnabled: boolean;
  ownerAuthorized: boolean;
  omniRouteEnabled: boolean;
  paidFallbackEnabled: boolean;
  neokensEnabled: boolean;
  qwen4Verified: boolean;
  dailyBudgetMinor: number;
  monthlyBudgetMinor: number;
  businessBudgetMinor: number;
  projectBudgetMinor: number;
  outboundEnabled: boolean;
  publicationEnabled: boolean;
  integrations: Record<"ghl" | "meta" | "google" | "stripe" | "n8n" | "supabase", boolean>;
  /** Presence only — credential values are never returned or logged. */
  credentialsPresent: Record<"ghl" | "meta" | "google" | "stripe" | "n8n" | "supabase", boolean>;
  warnings: string[];
}

function parseBool(env: Record<string, string | undefined>, name: string): boolean {
  return env[name]?.trim().toLowerCase() === "true";
}

function parseBudget(
  env: Record<string, string | undefined>,
  name: string,
  warnings: string[],
): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === "") return 0;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    warnings.push(`${name}="${raw}" is not a non-negative integer minor amount; defaulting to 0`);
    return 0;
  }
  return value;
}

export function parseVenturesEnv(
  env: Record<string, string | undefined> = {},
): VenturesEnvConfig {
  const warnings: string[] = [];
  const ownerAuthorized = parseBool(env, "TRINITY_VENTURES_OWNER_AUTHORIZED");
  // Outbound/publication/paid/NeoKens can only turn on with explicit owner
  // authorization; otherwise they are forced off with a warning.
  const gated = (name: string): boolean => {
    const requested = parseBool(env, name);
    if (requested && !ownerAuthorized) {
      warnings.push(`${name}=true ignored: TRINITY_VENTURES_OWNER_AUTHORIZED is not true`);
      return false;
    }
    return requested;
  };
  const credentialsPresent = {
    ghl: Boolean(env.VENTURES_GHL_API_KEY?.trim()),
    meta: Boolean(env.VENTURES_META_ACCESS_TOKEN?.trim()),
    google: Boolean(env.VENTURES_GOOGLE_CREDENTIALS?.trim()),
    stripe: Boolean(env.VENTURES_STRIPE_SECRET_KEY?.trim()),
    n8n: Boolean(env.VENTURES_N8N_WEBHOOK_SECRET?.trim()),
    supabase: Boolean(env.VENTURES_SUPABASE_SERVICE_KEY?.trim()),
  };
  const integrations = {
    ghl: parseBool(env, "VENTURES_GHL_ENABLED"),
    meta: parseBool(env, "VENTURES_META_ENABLED"),
    google: parseBool(env, "VENTURES_GOOGLE_ENABLED"),
    stripe: parseBool(env, "VENTURES_STRIPE_ENABLED"),
    n8n: parseBool(env, "VENTURES_N8N_ENABLED"),
    supabase: parseBool(env, "VENTURES_SUPABASE_ENABLED"),
  };
  for (const [name, enabled] of Object.entries(integrations)) {
    if (enabled && !credentialsPresent[name as keyof typeof credentialsPresent]) {
      warnings.push(`integration "${name}" enabled but credentials missing; it stays inert and breaks nothing`);
    }
  }
  return {
    venturesEnabled: parseBool(env, "TRINITY_VENTURES_ENABLED"),
    ownerAuthorized,
    omniRouteEnabled: parseBool(env, "OMNIROUTE_ENABLED"),
    paidFallbackEnabled: gated("OMNIROUTE_PAID_FALLBACK_ENABLED"),
    neokensEnabled: gated("OMNIROUTE_NEOKENS_ENABLED"),
    qwen4Verified: parseBool(env, "QWEN4_VERIFIED"),
    dailyBudgetMinor: parseBudget(env, "VENTURES_DAILY_BUDGET_MINOR", warnings),
    monthlyBudgetMinor: parseBudget(env, "VENTURES_MONTHLY_BUDGET_MINOR", warnings),
    businessBudgetMinor: parseBudget(env, "VENTURES_BUSINESS_BUDGET_MINOR", warnings),
    projectBudgetMinor: parseBudget(env, "VENTURES_PROJECT_BUDGET_MINOR", warnings),
    outboundEnabled: gated("VENTURES_OUTBOUND_ENABLED"),
    publicationEnabled: gated("VENTURES_PUBLICATION_ENABLED"),
    integrations,
    credentialsPresent,
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* §50 Persistent emergency-controls state model                       */
/* ------------------------------------------------------------------ */

/**
 * Ventures emergency scopes. Complements control/emergency-controls.ts
 * (DB-backed EmergencyControlsService over the contracts scopes); this is
 * the serializable Ventures state model with the same record shape
 * (scope/scopeId/halted/reason/updatedBy/updatedAt) plus actor role.
 * Agents can halt (fail-safe) but can NEVER override/clear a halt; only
 * the owner clears, and global halts are owner-only both ways.
 */
export const VENTURES_EMERGENCY_SCOPES = [
  "global",
  "venture",
  "campaign",
  "publication",
  "communication",
  "spending",
  "integration",
  "worker",
  "credential",
] as const;
export type VenturesEmergencyScope = (typeof VENTURES_EMERGENCY_SCOPES)[number];

export interface VenturesEmergencyRecord {
  scope: VenturesEmergencyScope;
  scopeId: string;
  halted: boolean;
  reason: string;
  updatedBy: string;
  actorRole: VentureAgentRole;
  updatedAt: string;
}

export interface VenturesEmergencySnapshot {
  version: 1;
  records: VenturesEmergencyRecord[];
}

export class VenturesEmergencyControls {
  private readonly records = new Map<string, VenturesEmergencyRecord>();

  private static key(scope: VenturesEmergencyScope, scopeId: string): string {
    return `${scope}:${scopeId}`;
  }

  public setHalt(input: {
    scope: VenturesEmergencyScope;
    scopeId: string;
    halted: boolean;
    reason: string;
    updatedBy: string;
    actorRole: VentureAgentRole;
    now?: Date;
  }): VenturesEmergencyRecord {
    const scopeId = assertNonEmpty(input.scopeId, "scopeId");
    const reason = assertNonEmpty(input.reason, "reason");
    const updatedBy = assertNonEmpty(input.updatedBy, "updatedBy");
    if (!(VENTURES_EMERGENCY_SCOPES as readonly string[]).includes(input.scope)) {
      throw new ValidationError(`Unknown emergency scope: ${input.scope}`);
    }
    const existing = this.records.get(VenturesEmergencyControls.key(input.scope, scopeId));
    if (!input.halted && existing?.halted && input.actorRole !== "owner") {
      throw new PolicyBlockedError(
        `Agents cannot override an active emergency halt (${input.scope}:${scopeId}); owner clearance required`,
        "EMERGENCY_HALT_ACTIVE",
        423,
        { scope: input.scope, scopeId },
      );
    }
    if (input.scope === "global" && input.actorRole !== "owner" && !input.halted) {
      throw new PolicyBlockedError(
        "Global emergency halt can only be cleared by the owner",
        "EMERGENCY_HALT_ACTIVE",
        423,
        { scope: input.scope, scopeId },
      );
    }
    const record: VenturesEmergencyRecord = {
      scope: input.scope,
      scopeId,
      halted: input.halted,
      reason,
      updatedBy,
      actorRole: input.actorRole,
      updatedAt: (input.now ?? new Date()).toISOString(),
    };
    this.records.set(VenturesEmergencyControls.key(input.scope, scopeId), record);
    return { ...record };
  }

  /** True when the specific scope OR the global scope is halted. */
  public isHalted(scope: VenturesEmergencyScope, scopeId: string): boolean {
    if (this.records.get(VenturesEmergencyControls.key("global", "*"))?.halted) return true;
    if (scope !== "global" && this.records.get(VenturesEmergencyControls.key("global", scopeId))?.halted) {
      return true;
    }
    return Boolean(this.records.get(VenturesEmergencyControls.key(scope, scopeId))?.halted);
  }

  public assertNotHalted(scope: VenturesEmergencyScope, scopeId: string): void {
    if (this.isHalted(scope, scopeId)) {
      throw new PolicyBlockedError(
        `Operation blocked by active Ventures emergency halt (${scope}:${scopeId})`,
        "EMERGENCY_HALT_ACTIVE",
        423,
        { scope, scopeId },
      );
    }
  }

  public listRecords(): VenturesEmergencyRecord[] {
    return [...this.records.values()].map((r) => ({ ...r }));
  }

  public serialize(): string {
    const snapshot: VenturesEmergencySnapshot = { version: 1, records: this.listRecords() };
    return JSON.stringify(snapshot);
  }

  public static restore(serialized: string): VenturesEmergencyControls {
    let parsed: VenturesEmergencySnapshot;
    try {
      parsed = JSON.parse(serialized) as VenturesEmergencySnapshot;
    } catch {
      throw new ValidationError("Invalid emergency-controls snapshot JSON");
    }
    if (parsed.version !== 1 || !Array.isArray(parsed.records)) {
      throw new ValidationError("Unsupported emergency-controls snapshot");
    }
    const controls = new VenturesEmergencyControls();
    for (const record of parsed.records) {
      if (!(VENTURES_EMERGENCY_SCOPES as readonly string[]).includes(record.scope)) {
        throw new ValidationError(`Unknown emergency scope in snapshot: ${record.scope}`);
      }
      controls.records.set(VenturesEmergencyControls.key(record.scope, record.scopeId), {
        ...record,
      });
    }
    return controls;
  }
}

/* ------------------------------------------------------------------ */
/* Counts                                                              */
/* ------------------------------------------------------------------ */

export function venturesFinanceOpsCounts(): {
  services: number;
  brands: number;
  categories: number;
  upstreamPoweredServices: number;
  attributionChannels: number;
  nonActualLedgerKinds: number;
  roleDescriptors: number;
  sentinelChecklistItems: number;
  sentinelMandatoryItems: number;
  scheduledIntelligence: number;
  envVars: number;
  emergencyScopes: number;
} {
  return {
    services: VENTURE_SERVICES.length,
    brands: new Set(VENTURE_SERVICES.map((s) => s.brand)).size,
    categories: new Set(VENTURE_SERVICES.map((s) => s.category)).size,
    upstreamPoweredServices: VENTURE_SERVICES.filter((s) => s.upstreamPowered).length,
    attributionChannels: ATTRIBUTION_CHANNELS.length,
    nonActualLedgerKinds: NON_ACTUAL_LEDGER_KINDS.length,
    roleDescriptors: VENTURE_ROLE_DESCRIPTORS.length,
    sentinelChecklistItems: SENTINEL_CHECKLIST.length,
    sentinelMandatoryItems: SENTINEL_CHECKLIST.filter((i) => i.mandatory).length,
    scheduledIntelligence: SCHEDULED_INTELLIGENCE.length,
    envVars: VENTURES_ENV_VARS.length,
    emergencyScopes: VENTURES_EMERGENCY_SCOPES.length,
  };
}
