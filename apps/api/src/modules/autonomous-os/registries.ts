/**
 * TRINITY OMNI Autonomous OS — specification delta registries (2026-12-22).
 * Source: owner-pasted Autonomous OS spec (49 capability areas, 18 businesses,
 * 11-step money loop) reconciled against main 48d438d. Enhance-only: these
 * registries classify and map to canonical modules built by earlier layers
 * (lifecycle/portfolio/frontend/sandbox/render/masterplan/excellence); they do
 * not replace them. States stay separate: sandbox != live, simulated !=
 * revenue. Verified revenue USD 0, live-verified 0%, production NO-GO.
 * Brand standard: >=92/100, zero critical defects (excellence module gate).
 */
export type FeatureState = "sandbox_verified" | "code_observed" | "blocked" | "specified";
export interface FeatureRecord {
  id: number; group: "executive" | "creative_commercial" | "infrastructure";
  name: string; state: FeatureState; canonicalModule: string;
  requiredBehavior: string; blocker?: string;
}
const F = (id: number, group: FeatureRecord["group"], name: string, state: FeatureState,
  canonicalModule: string, requiredBehavior: string, blocker?: string): FeatureRecord =>
  ({ id, group, name, state, canonicalModule, requiredBehavior, ...(blocker ? { blocker } : {}) });

export const FEATURE_REGISTRY: readonly FeatureRecord[] = [
  F(1,"executive","Constitution and goals","sandbox_verified","governance","Enforce objectives, budgets and company policies"),
  F(2,"executive","Repository reconciliation","code_observed","integrity","Detect duplication and architectural inconsistencies"),
  F(3,"executive","Core API","sandbox_verified","http/routes","Connect every agent, workflow and interface"),
  F(4,"executive","Supabase","sandbox_verified","platform","Persist all operations with workspace isolation","live schema parity: triapp schema not exposed via Data API (audited 2026-12-22)"),
  F(5,"executive","APEX executive brain","sandbox_verified","apex","Run the company and prioritize profit"),
  F(6,"executive","TRI/Jarvis","code_observed","jarvis + apps/mobile-expo","Personal voice-first executive companion","Samsung physical acceptance NC-02"),
  F(7,"executive","HERMES","sandbox_verified","hermes","Persistent conversations and communications"),
  F(8,"executive","NEXUS","sandbox_verified","nexus + agent-fabric","Execute parallel missions and workflows","PR #52 durable unification open, reconcile over current main"),
  F(9,"executive","SENTINEL","sandbox_verified","missions + excellence/critic-council","Independently inspect every deliverable"),
  F(10,"executive","Agent workforce","sandbox_verified","agents + autonomous-os/workforce","Provision and coordinate specialists"),
  F(11,"executive","Skill factory","sandbox_verified","skills","Discover, test and register new capabilities"),
  F(12,"executive","Organizational memory","sandbox_verified","memory + learning","Learn from outcomes and retain knowledge"),
  F(13,"executive","Model gateway","sandbox_verified","providers + revenue-engine/masterplan-gaps","Select best cost-quality model, free-first"),
  F(14,"executive","Tool and MCP gateway","code_observed","tools + mcp","Connect external tools securely"),
  F(15,"creative_commercial","Cinema and Creative Studio","code_observed","cinema + excellence","Produce premium images, campaigns and videos","actual artifact calibration >=92 unproven live"),
  F(16,"creative_commercial","YouTube engine","code_observed","youtube","Operate original content channels","OAuth/upload roundtrip uncommissioned"),
  F(17,"creative_commercial","GoHighLevel","blocked","growth + revenue/lifecycle","Manage CRM, funnels, payments and social publishing","workflows agency-blocked (Automation toggle); test-mode loop verified $61 test order, not revenue"),
  F(18,"creative_commercial","Customer acquisition","sandbox_verified","revenue/acquisition-factory","Discover and qualify potential customers; outreach consent-gated OFF"),
  F(19,"creative_commercial","Marketing and SEO","sandbox_verified","growth + ventures/seo","Generate organic traffic and conversions"),
  F(20,"creative_commercial","Ventures","sandbox_verified","ventures","Discover and launch new businesses"),
  F(21,"creative_commercial","Digital Revenue Engine","sandbox_verified","revenue-engine","Create and monetize digital assets"),
  F(22,"creative_commercial","Amazon KDP","code_observed","revenue-engine/kdp","Produce commercially ready books","print-ready artifact inspection pending"),
  F(23,"creative_commercial","Digital products","code_observed","revenue-engine/digital-products","Create courses, templates and downloadable products","premium artifact certification pending"),
  F(24,"creative_commercial","Marketplaces and POD","code_observed","revenue-engine/marketplaces","Distribute products through approved channels"),
  F(25,"creative_commercial","Quant research","sandbox_verified","quant","Paper-only financial research and simulation; never commercial income"),
  F(26,"creative_commercial","Portfolio finance","sandbox_verified","revenue-engine/portfolio-finance","Measure real profitability across businesses"),
  F(27,"infrastructure","Infrastructure and scheduler","code_observed","workflows/autonomous-scheduler","Operate continuously; one scheduler authority","Contabo/Render continuous execution unverified"),
  F(28,"infrastructure","Owner Web HQ","sandbox_verified","apps/web","Display live business intelligence"),
  F(29,"infrastructure","Native Android TRI","blocked","apps/android + apps/mobile-expo","Mobile voice-first access","Samsung physical acceptance NC-02"),
  F(30,"infrastructure","Integration dependency graph","sandbox_verified","integrity","Detect broken or disconnected components"),
  F(31,"infrastructure","Observability","code_observed","platform + integrity","Detect outages and alert the owner"),
  F(32,"infrastructure","Self-healing","sandbox_verified","integrity + lifecycle self-healing","Recover from operational failures; never weaken gates"),
  F(33,"infrastructure","Software factory","code_observed","skills + agent-fabric","Generate, test and repair software in isolated branches"),
  F(34,"infrastructure","Business lifecycle","sandbox_verified","revenue-engine/lifecycle + portfolio-autonomy","Manage opportunity through profitability"),
  F(35,"infrastructure","Customer portal","code_observed","commerce","Onboard and serve customers"),
  F(36,"infrastructure","Subscriptions","sandbox_verified","commerce","Collect recurring payments and manage access"),
  F(37,"infrastructure","Intellectual property","sandbox_verified","revenue-engine/ip-assets","Track asset ownership and commercial rights"),
  F(38,"infrastructure","YouTube monetization","specified","youtube","Reconcile actual platform income","no channel revenue evidence; USD 0"),
  F(39,"infrastructure","Accounting and tax","code_observed","financial","Track financial records and obligations"),
  F(40,"infrastructure","Voice, push and offline","code_observed","voice + push + phone","Proactively communicate with owner","Firebase push sending uncommissioned"),
  F(41,"infrastructure","AI benchmarking","code_observed","capability-brain + excellence/benchmarks","Learn which models and strategies work"),
  F(42,"infrastructure","Performance and scaling","code_observed","revenue-engine/masterplan-gaps","Allocate resources intelligently"),
  F(43,"infrastructure","Security","sandbox_verified","security","Prevent leaks and unauthorized actions"),
  F(44,"infrastructure","Deployment and recovery","code_observed","platform + sandbox","Safely deploy, back up and restore","staging live on Render free; production deploy NO-GO"),
  F(45,"infrastructure","Acceptance certification","code_observed","autonomous-os/certification","Verify features against requirements (7 levels)"),
  F(46,"infrastructure","Privacy","sandbox_verified","security + governance","Enforce consent and customer isolation"),
  F(47,"infrastructure","API compatibility","code_observed","packages/contracts","Maintain reliable cross-system contracts"),
  F(48,"infrastructure","Financial authorization","sandbox_verified","financial","Prevent unauthorized spending; prepaid USD 5/day ceiling"),
  F(49,"infrastructure","Commercial readiness","blocked","revenue-engine/commercial-pilot-harness","Demonstrate real end-to-end profitable sales","no verified collected revenue; USD 0"),
];
export function featureSummary() {
  const byState: Record<FeatureState, number> = { sandbox_verified: 0, code_observed: 0, blocked: 0, specified: 0 };
  for (const f of FEATURE_REGISTRY) byState[f.state]++;
  return { total: FEATURE_REGISTRY.length, byState,
    honesty: "Classification reconciled 2026-12-22 against main 48d438d; sandbox/code states never imply live or revenue verified (both 0%)." };
}

/** 18 intended commercial divisions. Not all launched; launchState is honest. */
export interface BusinessRecord {
  key: string; name: string; revenueModel: string;
  portfolioKey: string; isolation: "portfolio" | "independent";
  launchState: "pilot_test_mode" | "designed" | "not_launched";
}
const B = (key: string, name: string, revenueModel: string, portfolioKey: string,
  isolation: BusinessRecord["isolation"], launchState: BusinessRecord["launchState"]): BusinessRecord =>
  ({ key, name, revenueModel, portfolioKey, isolation, launchState });
export const BUSINESS_REGISTRY: readonly BusinessRecord[] = [
  B("trinity_creative_agency","Trinity Creative Agency","Projects and monthly retainers","trinity_ad","portfolio","designed"),
  B("digital_product_factory","Digital Product Factory","Automated digital sales","digital_products","portfolio","pilot_test_mode"),
  B("micro_saas_factory","Micro-SaaS Factory","Monthly recurring revenue","software_ventures","portfolio","not_launched"),
  B("ai_agent_factory","AI Agent Factory","Setup fees and subscriptions","ai_agent_factory","portfolio","designed"),
  B("youtube_media_network","YouTube Media Network","Advertising, sponsorships, affiliate","youtube","portfolio","designed"),
  B("ai_character_entertainment","AI Character Entertainment Studio","Sponsorships, licensing, merchandise","comedy_media","portfolio","designed"),
  B("publishing_house","Publishing House","Book sales and royalties","digital_products","portfolio","designed"),
  B("seo_organic_growth_agency","SEO & Organic Growth Agency","Monthly client retainers","trinity_ad","portfolio","not_launched"),
  B("lead_generation_agency","Lead Generation Agency","Qualified leads and service contracts","trinity_ad","portfolio","not_launched"),
  B("website_experience_studio","Website Experience Studio","Development fees and maintenance","trinity_ad","portfolio","designed"),
  B("online_education","Online Education","Course sales and memberships","digital_products","portfolio","designed"),
  B("atome_design","Atomé Design","Physical art and commissions","atome_design","independent","designed"),
  B("petwise","PETWISE","Digital products and approved partnerships","petwise","independent","designed"),
  B("digital_asset_marketplace","Digital Asset Marketplace","Asset sales and licensing","digital_products","portfolio","not_launched"),
  B("business_intelligence_services","Business Intelligence Services","Reports and recurring subscriptions","software_ventures","portfolio","not_launched"),
  B("affiliate_media","Affiliate Media","Affiliate commissions (disclosed)","youtube","portfolio","not_launched"),
  B("print_on_demand_studio","Print-on-Demand Studio","Physical product margins","digital_products","portfolio","not_launched"),
  B("automation_as_a_service","Automation-as-a-Service","Implementation and recurring service fees","ai_agent_factory","portfolio","designed"),
];
export const QUANT_ISOLATION_NOTE =
  "Quant research is separate from commercial operating income; simulated trading never counts as money earned. LEX/client/owner-private scopes are never portfolio businesses.";

/** Intelligence Registry categories (§10) — logical tree over canonical stores. */
export const INTELLIGENCE_REGISTRY = [
  "company_constitution","executive_strategy","business_knowledge","agent_role_instructions",
  "skill_library","creative_direction/photography","creative_direction/cinematography",
  "creative_direction/branding","creative_direction/typography","creative_direction/motion_design",
  "creative_direction/quality_evaluation","product_creation","marketing_intelligence",
  "sales_intelligence","engineering_standards","customer_success","financial_policies",
  "evaluation_datasets","successful_execution_memory",
] as const;
export interface ExecutionContextRecord {
  taskId: string; categories: string[]; promptVersion: string; model: string;
  referenceAssetIds: string[]; rubricVersion: string; budgetCents: number;
}
export function validateExecutionContext(r: ExecutionContextRecord): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!r.taskId?.trim()) errors.push("taskId required");
  if (!r.promptVersion?.trim()) errors.push("promptVersion required: every execution records prompt version");
  if (!r.model?.trim()) errors.push("model required");
  if (!r.rubricVersion?.trim()) errors.push("rubricVersion required");
  if (!Number.isInteger(r.budgetCents) || r.budgetCents < 0 || r.budgetCents > 500)
    errors.push("budgetCents must be integer 0..500 (USD 5/day prepaid ceiling)");
  for (const c of r.categories)
    if (!(INTELLIGENCE_REGISTRY as readonly string[]).includes(c)) errors.push(`unknown intelligence category: ${c}`);
  return { valid: errors.length === 0, errors };
}
