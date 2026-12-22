import { BusinessRegistry, type BusinessRegistrySnapshot } from "./business-registry.js";
import { DigitalProductFactory, type DigitalProductFactorySnapshot } from "./digital-products.js";
import { IpAssetEngine, type IpAssetEngineSnapshot } from "./ip-assets.js";
import { KdpEngine, type KdpEngineSnapshot, type RoyaltyCalculator } from "./kdp.js";
import { MarketplaceRegistry, type MarketplaceRegistrySnapshot } from "./marketplaces.js";
import { PortfolioFinance, type PortfolioFinanceSnapshot } from "./portfolio-finance.js";
import { systemClock, uuidIdGenerator, type EngineClock, type IdGenerator } from "./types.js";

/**
 * Digital Revenue Engine — public service API (Partition A core).
 *
 * The routes partition wires HTTP endpoints to `DigitalRevenueEngine`;
 * the migrations partition persists `snapshot()` state into Supabase.
 * Existing systems remain authoritative for money (commerce ledger),
 * binary assets (private assets), spend ceilings (financial governor)
 * and emergency halts (emergency controls) — this engine extends them
 * through the adapter ports exported below.
 */

export * from "./types.js";
export * from "./business-registry.js";
export * from "./opportunity-scoring.js";
export * from "./ip-assets.js";
export * from "./kdp.js";
export * from "./kdp-reports.js";
export * from "./digital-products.js";
export * from "./marketplaces.js";
export * from "./portfolio-finance.js";
export * from "./pilot-catalogue.js";
export * from "./unit-economics.js";
export * from "./commercial-pilot-harness.js";
// Layer 12 Revenue Engine completion (sandbox, fail-closed, production NO-GO).
export * from "./revenue-persistence.js";
export * from "./market-evidence.js";
export * from "./brand-clearance.js";
export * from "./creative-production.js";
export * from "./marketplace-sandbox.js";
export * from "./storefront-sandbox.js";
export * from "./attribution-core.js";
export * from "./revenue-orchestration.js";
export * from "./optimization-loop.js";
export * from "./product-workflows.js";

export interface DigitalRevenueEngineSnapshot {
  version: 1;
  businesses: BusinessRegistrySnapshot;
  ipAssets: IpAssetEngineSnapshot;
  kdp: KdpEngineSnapshot;
  products: DigitalProductFactorySnapshot;
  marketplaces: MarketplaceRegistrySnapshot;
  finance: PortfolioFinanceSnapshot;
}

export interface DigitalRevenueEngineOptions {
  clock?: EngineClock;
  ids?: IdGenerator;
  /** Lower-only override of the USD 5/day aggregate prepaid ceiling. */
  globalDailyCapMinor?: number;
  royalties?: RoyaltyCalculator;
}

export class DigitalRevenueEngine {
  public readonly businesses: BusinessRegistry;
  public readonly ipAssets: IpAssetEngine;
  public readonly kdp: KdpEngine;
  public readonly products: DigitalProductFactory;
  public readonly marketplaces: MarketplaceRegistry;
  public readonly finance: PortfolioFinance;

  public constructor(options?: DigitalRevenueEngineOptions) {
    const clock = options?.clock ?? systemClock;
    const ids = options?.ids ?? uuidIdGenerator;
    this.businesses = new BusinessRegistry({
      clock,
      ids,
      ...(options?.globalDailyCapMinor !== undefined
        ? { globalDailyCapMinor: options.globalDailyCapMinor }
        : {}),
    });
    this.ipAssets = new IpAssetEngine({ clock, ids });
    this.kdp = new KdpEngine({
      clock,
      ids,
      ...(options?.royalties !== undefined ? { royalties: options.royalties } : {}),
    });
    this.products = new DigitalProductFactory({ clock, ids });
    this.marketplaces = new MarketplaceRegistry({ clock });
    this.finance = new PortfolioFinance({ clock, ids });
  }

  public snapshot(): DigitalRevenueEngineSnapshot {
    return {
      version: 1,
      businesses: this.businesses.snapshot(),
      ipAssets: this.ipAssets.snapshot(),
      kdp: this.kdp.snapshot(),
      products: this.products.snapshot(),
      marketplaces: this.marketplaces.snapshot(),
      finance: this.finance.snapshot(),
    };
  }

  public static restore(
    snapshot: DigitalRevenueEngineSnapshot,
    options?: DigitalRevenueEngineOptions,
  ): DigitalRevenueEngine {
    if (snapshot.version !== 1) {
      throw new Error(`Unsupported DigitalRevenueEngine snapshot version: ${snapshot.version}`);
    }
    const engine = new DigitalRevenueEngine(options);
    const clock = options?.clock ?? systemClock;
    const ids = options?.ids ?? uuidIdGenerator;
    const restored = engine as {
      businesses: BusinessRegistry;
      ipAssets: IpAssetEngine;
      kdp: KdpEngine;
      products: DigitalProductFactory;
      marketplaces: MarketplaceRegistry;
      finance: PortfolioFinance;
    };
    restored.businesses = BusinessRegistry.restore(snapshot.businesses, {
      clock,
      ids,
      ...(options?.globalDailyCapMinor !== undefined
        ? { globalDailyCapMinor: options.globalDailyCapMinor }
        : {}),
    });
    restored.ipAssets = IpAssetEngine.restore(snapshot.ipAssets, { clock, ids });
    restored.kdp = KdpEngine.restore(snapshot.kdp, {
      clock,
      ids,
      ...(options?.royalties !== undefined ? { royalties: options.royalties } : {}),
    });
    restored.products = DigitalProductFactory.restore(snapshot.products, { clock, ids });
    restored.marketplaces = MarketplaceRegistry.restore(snapshot.marketplaces, { clock });
    restored.finance = PortfolioFinance.restore(snapshot.finance, { clock, ids });
    return engine;
  }
}

export * from "./lifecycle.js";
export * from "./portfolio-autonomy.js";
export * from "./masterplan-gaps.js";
