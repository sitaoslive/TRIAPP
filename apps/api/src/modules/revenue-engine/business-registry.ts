import {
  BudgetPolicyError,
  ConflictError,
  NotFoundError,
  PolicyBlockedError,
  ValidationError,
} from "../../errors/app-error.js";
import { DEFAULT_GLOBAL_DAILY_CAP_CENTS } from "../financial/financial-governor.js";
import {
  assertCurrency,
  assertNonEmpty,
  assertNonNegativeMinor,
  cloneRecord,
  systemClock,
  uuidIdGenerator,
  type CurrencyCode,
  type EngineClock,
  type IdGenerator,
} from "./types.js";

/**
 * Business registry for the Digital Revenue Engine.
 *
 * Twenty business types (P0/P1/P2) under eight TRINITY brands. Every
 * business entity is isolated to one workspace (AGENTS.md rule 17: no
 * mixing unrelated project data), defaults to supervised automation and a
 * spend budget of exactly 0, and can never authorize spend above the
 * global USD 5/day prepaid ceiling owned by FinancialGovernor.
 */

export type BusinessPriority = "P0" | "P1" | "P2";

export type BusinessTypeId =
  | "kdp_publishing"
  | "digital_printables"
  | "business_templates"
  | "ai_automation_packages"
  | "ebooks_guides"
  | "creative_asset_licensing"
  | "website_framer_templates"
  | "digital_courses"
  | "design_bundles"
  | "crm_workflow_templates"
  | "print_on_demand"
  | "micro_saas"
  | "digital_memberships"
  | "affiliate_publishing"
  | "subscription_asset_library"
  | "niche_newsletters"
  | "resource_directories"
  | "white_label_tools"
  | "industry_ai_assistants"
  | "b2b_licensing";

export type BrandId =
  | "TRINITY_PRESS"
  | "TRINITY_DIGITAL"
  | "TRINITY_ASSETS"
  | "TRINITY_ACADEMY"
  | "TRINITY_AUTOMATE"
  | "TRINITY_LABS"
  | "TRINITY_GOODS"
  | "TRINITY_MEDIA";

export interface BrandDefinition {
  id: BrandId;
  displayName: string;
  focus: string;
}

export const BRANDS: readonly BrandDefinition[] = [
  { id: "TRINITY_PRESS", displayName: "TRINITY PRESS", focus: "Books and publishing (KDP, ebooks, guides)" },
  { id: "TRINITY_DIGITAL", displayName: "TRINITY DIGITAL", focus: "Downloadable digital products and printables" },
  { id: "TRINITY_ASSETS", displayName: "TRINITY ASSETS", focus: "Creative assets, bundles and licensing" },
  { id: "TRINITY_ACADEMY", displayName: "TRINITY ACADEMY", focus: "Courses and education products" },
  { id: "TRINITY_AUTOMATE", displayName: "TRINITY AUTOMATE", focus: "AI automation packages and workflow templates" },
  { id: "TRINITY_LABS", displayName: "TRINITY LABS", focus: "Micro-SaaS, tools and experiments" },
  { id: "TRINITY_GOODS", displayName: "TRINITY GOODS", focus: "Print-on-demand and physical goods" },
  { id: "TRINITY_MEDIA", displayName: "TRINITY MEDIA", focus: "Newsletters, directories and affiliate publishing" },
];

export interface BusinessTypeDefinition {
  id: BusinessTypeId;
  priority: BusinessPriority;
  displayName: string;
  defaultBrand: BrandId;
  description: string;
  /** Marketplaces this type can plausibly sell through; not a connection claim. */
  candidateMarketplaces: readonly string[];
}

export const BUSINESS_TYPES: readonly BusinessTypeDefinition[] = [
  // P0 — launch first
  { id: "kdp_publishing", priority: "P0", displayName: "KDP Publishing", defaultBrand: "TRINITY_PRESS", description: "Paperback/ebook publishing via Amazon KDP (guided manual publishing; no public KDP publishing API).", candidateMarketplaces: ["kdp"] },
  { id: "digital_printables", priority: "P0", displayName: "Digital Printables", defaultBrand: "TRINITY_DIGITAL", description: "Printable planners, trackers, worksheets and wall art sold as downloads.", candidateMarketplaces: ["etsy", "gumroad", "payhip", "shopify", "own_store"] },
  { id: "business_templates", priority: "P0", displayName: "Business Templates", defaultBrand: "TRINITY_DIGITAL", description: "Productivity, operations and social-media template bundles.", candidateMarketplaces: ["etsy", "gumroad", "payhip", "shopify", "own_store"] },
  { id: "ai_automation_packages", priority: "P0", displayName: "AI Automation Packages", defaultBrand: "TRINITY_AUTOMATE", description: "Packaged AI workflow automations with setup guides and support tiers.", candidateMarketplaces: ["gumroad", "payhip", "shopify", "own_store"] },
  // P1 — expand once P0 revenue is verified
  { id: "ebooks_guides", priority: "P1", displayName: "Ebooks & Guides", defaultBrand: "TRINITY_PRESS", description: "Long-form ebooks and practical guides.", candidateMarketplaces: ["kdp", "gumroad", "payhip", "own_store"] },
  { id: "creative_asset_licensing", priority: "P1", displayName: "Creative Asset Licensing", defaultBrand: "TRINITY_ASSETS", description: "Licensing of illustration/design asset libraries by tier.", candidateMarketplaces: ["gumroad", "payhip", "shopify", "own_store", "affiliates"] },
  { id: "website_framer_templates", priority: "P1", displayName: "Website / Framer Templates", defaultBrand: "TRINITY_DIGITAL", description: "Framer and website templates sold via marketplace or direct.", candidateMarketplaces: ["framer", "gumroad", "own_store"] },
  { id: "digital_courses", priority: "P1", displayName: "Digital Courses", defaultBrand: "TRINITY_ACADEMY", description: "Self-paced courses with downloadable materials.", candidateMarketplaces: ["gumroad", "payhip", "shopify", "own_store"] },
  { id: "design_bundles", priority: "P1", displayName: "Design Bundles", defaultBrand: "TRINITY_ASSETS", description: "Curated bundles of design assets at bundle pricing.", candidateMarketplaces: ["etsy", "gumroad", "payhip", "own_store"] },
  { id: "crm_workflow_templates", priority: "P1", displayName: "CRM Workflow Templates", defaultBrand: "TRINITY_AUTOMATE", description: "CRM pipeline, automation and follow-up workflow templates.", candidateMarketplaces: ["gumroad", "payhip", "own_store"] },
  // P2 — later / opportunistic
  { id: "print_on_demand", priority: "P2", displayName: "Print on Demand", defaultBrand: "TRINITY_GOODS", description: "POD products fulfilled by Printful/Printify-class providers.", candidateMarketplaces: ["printful", "printify", "etsy", "shopify", "own_store"] },
  { id: "micro_saas", priority: "P2", displayName: "Micro-SaaS", defaultBrand: "TRINITY_LABS", description: "Small subscription software tools.", candidateMarketplaces: ["own_store", "shopify"] },
  { id: "digital_memberships", priority: "P2", displayName: "Digital Memberships", defaultBrand: "TRINITY_ACADEMY", description: "Membership access to libraries, community and drops.", candidateMarketplaces: ["payhip", "shopify", "own_store"] },
  { id: "affiliate_publishing", priority: "P2", displayName: "Affiliate Publishing", defaultBrand: "TRINITY_MEDIA", description: "Content that earns disclosed affiliate commissions.", candidateMarketplaces: ["affiliates", "own_store"] },
  { id: "subscription_asset_library", priority: "P2", displayName: "Subscription Asset Library", defaultBrand: "TRINITY_ASSETS", description: "Recurring-access creative asset library.", candidateMarketplaces: ["payhip", "shopify", "own_store"] },
  { id: "niche_newsletters", priority: "P2", displayName: "Niche Newsletters", defaultBrand: "TRINITY_MEDIA", description: "Paid/free niche newsletters with sponsorship and paid tiers.", candidateMarketplaces: ["own_store", "affiliates"] },
  { id: "resource_directories", priority: "P2", displayName: "Resource Directories", defaultBrand: "TRINITY_MEDIA", description: "Curated paid/free resource directories.", candidateMarketplaces: ["own_store", "gumroad"] },
  { id: "white_label_tools", priority: "P2", displayName: "White-Label Tools", defaultBrand: "TRINITY_LABS", description: "White-label licensing of internal tools to other businesses.", candidateMarketplaces: ["own_store"] },
  { id: "industry_ai_assistants", priority: "P2", displayName: "Industry AI Assistants", defaultBrand: "TRINITY_AUTOMATE", description: "Vertical AI assistants packaged per industry.", candidateMarketplaces: ["own_store", "shopify"] },
  { id: "b2b_licensing", priority: "P2", displayName: "B2B Licensing", defaultBrand: "TRINITY_ASSETS", description: "Business-to-business licensing of IP, content and tools.", candidateMarketplaces: ["own_store"] },
];

const BUSINESS_TYPE_BY_ID = new Map<BusinessTypeId, BusinessTypeDefinition>(
  BUSINESS_TYPES.map((t) => [t.id, t]),
);
const BRAND_BY_ID = new Map<BrandId, BrandDefinition>(BRANDS.map((b) => [b.id, b]));

export function getBusinessType(id: BusinessTypeId): BusinessTypeDefinition {
  const found = BUSINESS_TYPE_BY_ID.get(id);
  if (!found) {
    throw new ValidationError(`Unknown business type: ${id}`);
  }
  return found;
}

export function getBrand(id: BrandId): BrandDefinition {
  const found = BRAND_BY_ID.get(id);
  if (!found) {
    throw new ValidationError(`Unknown brand: ${id}`);
  }
  return found;
}

export type AutomationMode = "supervised" | "controlled" | "advanced";
export type BusinessStatus = "active" | "paused" | "emergency_stopped" | "archived";

export interface BusinessBudget {
  /** Per-business daily spend cap in minor units. Default 0 = no spend. */
  dailySpendCapMinor: number;
  /** Per-business monthly spend cap in minor units. Default 0 = no spend. */
  monthlySpendCapMinor: number;
  currency: CurrencyCode;
  /** Always true: AGENTS.md rule 6 (prepaid only, no automatic top-ups). */
  prepaidOnly: true;
}

export interface BusinessEntity {
  id: string;
  workspaceId: string;
  typeId: BusinessTypeId;
  priority: BusinessPriority;
  brandId: BrandId;
  name: string;
  slug: string;
  status: BusinessStatus;
  automationMode: AutomationMode;
  budget: BusinessBudget;
  /** Operator notes; never used as evidence of revenue or connection. */
  notes: string;
  createdAt: string;
  updatedAt: string;
  statusReason: string | null;
}

export interface SpendAuthorizationRequest {
  businessId: string;
  workspaceId: string;
  amountMinor: number;
  currency: string;
  purpose: string;
  /** Required in supervised mode: reference to an explicit owner approval. */
  approvalRef?: string;
  /** Prepaid provider wallet that would fund the spend (FinancialGovernor). */
  provider?: string;
  now?: Date;
}

export interface SpendAuthorization {
  businessId: string;
  amountMinor: number;
  currency: CurrencyCode;
  purpose: string;
  authorizedAt: string;
  mode: AutomationMode;
  approvalRef: string | null;
  remainingDailyCapMinor: number;
  remainingGlobalDailyCapMinor: number;
}

interface SpendEntry {
  businessId: string;
  amountMinor: number;
  currency: CurrencyCode;
  day: string; // YYYY-MM-DD UTC
  month: string; // YYYY-MM UTC
  purpose: string;
  authorizedAt: string;
}

export interface BusinessRegistrySnapshot {
  businesses: BusinessEntity[];
  spendEntries: SpendEntry[];
}

function dayBucket(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) {
    throw new ValidationError(`Business name does not produce a usable slug: ${name}`);
  }
  return slug;
}

export class BusinessRegistry {
  private readonly businesses = new Map<string, BusinessEntity>();
  private spendEntries: SpendEntry[] = [];
  private readonly clock: EngineClock;
  private readonly ids: IdGenerator;
  /** Global aggregate daily ceiling (USD minor units) across ALL businesses. */
  public readonly globalDailyCapMinor: number;

  public constructor(options?: {
    clock?: EngineClock;
    ids?: IdGenerator;
    globalDailyCapMinor?: number;
  }) {
    this.clock = options?.clock ?? systemClock;
    this.ids = options?.ids ?? uuidIdGenerator;
    const cap = options?.globalDailyCapMinor ?? DEFAULT_GLOBAL_DAILY_CAP_CENTS;
    if (!Number.isInteger(cap) || cap < 0 || cap > DEFAULT_GLOBAL_DAILY_CAP_CENTS) {
      throw new ValidationError(
        `globalDailyCapMinor must be an integer in [0, ${DEFAULT_GLOBAL_DAILY_CAP_CENTS}] (USD 5/day prepaid ceiling); it can be lowered, never raised here`,
      );
    }
    this.globalDailyCapMinor = cap;
  }

  public listBusinessTypes(priority?: BusinessPriority): BusinessTypeDefinition[] {
    return BUSINESS_TYPES.filter((t) => priority === undefined || t.priority === priority).map(
      (t) => cloneRecord(t),
    );
  }

  public listBrands(): BrandDefinition[] {
    return BRANDS.map((b) => cloneRecord(b));
  }

  public createBusiness(input: {
    workspaceId: string;
    typeId: BusinessTypeId;
    name: string;
    brandId?: BrandId;
    automationMode?: AutomationMode;
    dailySpendCapMinor?: number;
    monthlySpendCapMinor?: number;
    currency?: string;
    notes?: string;
    now?: Date;
  }): BusinessEntity {
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const type = getBusinessType(input.typeId);
    const brand = getBrand(input.brandId ?? type.defaultBrand);
    const name = assertNonEmpty(input.name, "name");
    const slug = slugify(name);
    for (const existing of this.businesses.values()) {
      if (existing.workspaceId === workspaceId && existing.slug === slug && existing.status !== "archived") {
        throw new ConflictError(`Business slug already exists in workspace: ${slug}`);
      }
    }
    const dailySpendCapMinor = assertNonNegativeMinor(input.dailySpendCapMinor ?? 0, "dailySpendCapMinor");
    const monthlySpendCapMinor = assertNonNegativeMinor(
      input.monthlySpendCapMinor ?? 0,
      "monthlySpendCapMinor",
    );
    this.assertCapsWithinGlobalCeiling(dailySpendCapMinor);
    if (monthlySpendCapMinor > 0 && dailySpendCapMinor === 0) {
      throw new ValidationError("monthlySpendCapMinor > 0 requires a non-zero dailySpendCapMinor");
    }
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    const entity: BusinessEntity = {
      id: this.ids.next("biz"),
      workspaceId,
      typeId: type.id,
      priority: type.priority,
      brandId: brand.id,
      name,
      slug,
      status: "active",
      automationMode: input.automationMode ?? "supervised",
      budget: {
        dailySpendCapMinor,
        monthlySpendCapMinor,
        currency: assertCurrency(input.currency ?? "USD"),
        prepaidOnly: true,
      },
      notes: input.notes?.trim() ?? "",
      createdAt: nowIso,
      updatedAt: nowIso,
      statusReason: null,
    };
    this.businesses.set(entity.id, entity);
    return cloneRecord(entity);
  }

  private assertCapsWithinGlobalCeiling(dailySpendCapMinor: number): void {
    if (dailySpendCapMinor > this.globalDailyCapMinor) {
      throw new BudgetPolicyError(
        `dailySpendCapMinor ${dailySpendCapMinor} exceeds the global USD 5/day prepaid ceiling (${this.globalDailyCapMinor} minor units)`,
        "BUDGET_EXCEEDED",
        { dailySpendCapMinor, globalDailyCapMinor: this.globalDailyCapMinor },
      );
    }
  }

  /** Isolation: a business is only visible inside its own workspace. */
  public getBusiness(workspaceId: string, businessId: string): BusinessEntity {
    const found = this.businesses.get(businessId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Business not found in workspace");
    }
    return cloneRecord(found);
  }

  public listBusinesses(
    workspaceId: string,
    filter?: { status?: BusinessStatus; brandId?: BrandId; priority?: BusinessPriority },
  ): BusinessEntity[] {
    return [...this.businesses.values()]
      .filter((b) => b.workspaceId === workspaceId)
      .filter((b) => filter?.status === undefined || b.status === filter.status)
      .filter((b) => filter?.brandId === undefined || b.brandId === filter.brandId)
      .filter((b) => filter?.priority === undefined || b.priority === filter.priority)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((b) => cloneRecord(b));
  }

  private mutate(
    workspaceId: string,
    businessId: string,
    now: Date | undefined,
    fn: (entity: BusinessEntity) => void,
  ): BusinessEntity {
    const found = this.businesses.get(businessId);
    if (!found || found.workspaceId !== workspaceId) {
      throw new NotFoundError("Business not found in workspace");
    }
    fn(found);
    found.updatedAt = (now ?? this.clock.now()).toISOString();
    return cloneRecord(found);
  }

  public setAutomationMode(
    workspaceId: string,
    businessId: string,
    mode: AutomationMode,
    now?: Date,
  ): BusinessEntity {
    if (mode !== "supervised" && mode !== "controlled" && mode !== "advanced") {
      throw new ValidationError(`Unknown automation mode: ${mode}`);
    }
    return this.mutate(workspaceId, businessId, now, (entity) => {
      if (entity.status === "archived") {
        throw new ConflictError("Cannot change automation mode of an archived business");
      }
      entity.automationMode = mode;
    });
  }

  public setBudget(
    workspaceId: string,
    businessId: string,
    budget: { dailySpendCapMinor: number; monthlySpendCapMinor: number; currency?: string },
    now?: Date,
  ): BusinessEntity {
    const daily = assertNonNegativeMinor(budget.dailySpendCapMinor, "dailySpendCapMinor");
    const monthly = assertNonNegativeMinor(budget.monthlySpendCapMinor, "monthlySpendCapMinor");
    this.assertCapsWithinGlobalCeiling(daily);
    return this.mutate(workspaceId, businessId, now, (entity) => {
      entity.budget = {
        dailySpendCapMinor: daily,
        monthlySpendCapMinor: monthly,
        currency: assertCurrency(budget.currency ?? entity.budget.currency),
        prepaidOnly: true,
      };
    });
  }

  public pauseBusiness(workspaceId: string, businessId: string, reason: string, now?: Date): BusinessEntity {
    const trimmed = assertNonEmpty(reason, "reason");
    return this.mutate(workspaceId, businessId, now, (entity) => {
      if (entity.status === "archived") throw new ConflictError("Business is archived");
      entity.status = "paused";
      entity.statusReason = trimmed;
    });
  }

  /** Emergency stop: blocks spend and automation until explicitly resumed. */
  public emergencyStopBusiness(
    workspaceId: string,
    businessId: string,
    reason: string,
    now?: Date,
  ): BusinessEntity {
    const trimmed = assertNonEmpty(reason, "reason");
    return this.mutate(workspaceId, businessId, now, (entity) => {
      if (entity.status === "archived") throw new ConflictError("Business is archived");
      entity.status = "emergency_stopped";
      entity.statusReason = trimmed;
    });
  }

  public resumeBusiness(workspaceId: string, businessId: string, now?: Date): BusinessEntity {
    return this.mutate(workspaceId, businessId, now, (entity) => {
    if (entity.status === "archived") throw new ConflictError("Business is archived");
      entity.status = "active";
      entity.statusReason = null;
    });
  }

  public archiveBusiness(workspaceId: string, businessId: string, reason: string, now?: Date): BusinessEntity {
    const trimmed = assertNonEmpty(reason, "reason");
    return this.mutate(workspaceId, businessId, now, (entity) => {
      entity.status = "archived";
      entity.statusReason = trimmed;
    });
  }

  /** Fail-closed gate used before any automated/commercial action. */
  public assertBusinessOperable(workspaceId: string, businessId: string): BusinessEntity {
    const entity = this.getBusiness(workspaceId, businessId);
    if (entity.status === "emergency_stopped") {
      throw new PolicyBlockedError(
        `Business ${entity.slug} is emergency-stopped: ${entity.statusReason ?? "no reason recorded"}`,
        "EMERGENCY_HALT_ACTIVE",
        423,
        { businessId: entity.id },
      );
    }
    if (entity.status !== "active") {
      throw new PolicyBlockedError(
        `Business ${entity.slug} is not active (status=${entity.status})`,
        "EMERGENCY_HALT_ACTIVE",
        423,
        { businessId: entity.id, status: entity.status },
      );
    }
    return entity;
  }

  public spentOnDay(businessId: string, day: string): number {
    return this.spendEntries
      .filter((e) => e.businessId === businessId && e.day === day)
      .reduce((sum, e) => sum + e.amountMinor, 0);
  }

  public globalSpentOnDay(day: string): number {
    return this.spendEntries.filter((e) => e.day === day).reduce((sum, e) => sum + e.amountMinor, 0);
  }

  /**
   * Authorize (and record) a spend against business + global caps.
   * Default budget is 0, so any positive spend is blocked until the owner
   * raises caps within the USD 5/day prepaid ceiling. Supervised mode
   * additionally requires an explicit approval reference for every spend.
   * This records authorization only; actual provider charging stays with
   * FinancialGovernor reservations in the wiring layer.
   */
  public authorizeSpend(request: SpendAuthorizationRequest): SpendAuthorization {
    const entity = this.assertBusinessOperable(request.workspaceId, request.businessId);
    const amountMinor = assertNonNegativeMinor(request.amountMinor, "amountMinor");
    const currency = assertCurrency(request.currency);
    const purpose = assertNonEmpty(request.purpose, "purpose");
    if (currency !== entity.budget.currency) {
      throw new ValidationError(
        `Spend currency ${currency} does not match business budget currency ${entity.budget.currency}; convert explicitly before authorizing`,
      );
    }
    if (entity.automationMode === "supervised" && amountMinor > 0 && !request.approvalRef?.trim()) {
      throw new PolicyBlockedError(
        "Supervised automation mode requires an explicit approvalRef for any spend",
        "APPROVAL_REQUIRED",
        403,
        { businessId: entity.id },
      );
    }
    const now = request.now ?? this.clock.now();
    const day = dayBucket(now);
    const month = day.slice(0, 7);
    const spentToday = this.spentOnDay(entity.id, day);
    if (spentToday + amountMinor > entity.budget.dailySpendCapMinor) {
      throw new BudgetPolicyError(
        `Spend of ${amountMinor} would exceed business daily cap ${entity.budget.dailySpendCapMinor} (already authorized today: ${spentToday})`,
        "BUDGET_EXCEEDED",
        { businessId: entity.id, amountMinor, spentToday, dailySpendCapMinor: entity.budget.dailySpendCapMinor },
      );
    }
    const spentThisMonth = this.spendEntries
      .filter((e) => e.businessId === entity.id && e.month === month)
      .reduce((sum, e) => sum + e.amountMinor, 0);
    if (entity.budget.monthlySpendCapMinor > 0 && spentThisMonth + amountMinor > entity.budget.monthlySpendCapMinor) {
      throw new BudgetPolicyError(
        `Spend of ${amountMinor} would exceed business monthly cap ${entity.budget.monthlySpendCapMinor} (already authorized this month: ${spentThisMonth})`,
        "BUDGET_EXCEEDED",
        { businessId: entity.id, amountMinor, spentThisMonth },
      );
    }
    const globalSpentToday = this.globalSpentOnDay(day);
    if (globalSpentToday + amountMinor > this.globalDailyCapMinor) {
      throw new BudgetPolicyError(
        `Spend of ${amountMinor} would exceed the global USD 5/day prepaid ceiling (${this.globalDailyCapMinor}); already authorized today across all businesses: ${globalSpentToday}`,
        "BUDGET_EXCEEDED",
        { amountMinor, globalSpentToday, globalDailyCapMinor: this.globalDailyCapMinor },
      );
    }
    if (amountMinor > 0) {
      this.spendEntries.push({
        businessId: entity.id,
        amountMinor,
        currency,
        day,
        month,
        purpose,
        authorizedAt: now.toISOString(),
      });
    }
    return {
      businessId: entity.id,
      amountMinor,
      currency,
      purpose,
      authorizedAt: now.toISOString(),
      mode: entity.automationMode,
      approvalRef: request.approvalRef?.trim() || null,
      remainingDailyCapMinor: entity.budget.dailySpendCapMinor - spentToday - amountMinor,
      remainingGlobalDailyCapMinor: this.globalDailyCapMinor - globalSpentToday - amountMinor,
    };
  }

  public snapshot(): BusinessRegistrySnapshot {
    return cloneRecord({
      businesses: [...this.businesses.values()],
      spendEntries: this.spendEntries,
    });
  }

  public static restore(
    snapshot: BusinessRegistrySnapshot,
    options?: { clock?: EngineClock; ids?: IdGenerator; globalDailyCapMinor?: number },
  ): BusinessRegistry {
    const registry = new BusinessRegistry(options);
    for (const business of snapshot.businesses) {
      getBusinessType(business.typeId);
      getBrand(business.brandId);
      registry.businesses.set(business.id, cloneRecord(business));
    }
    registry.spendEntries = cloneRecord(snapshot.spendEntries);
    return registry;
  }
}
