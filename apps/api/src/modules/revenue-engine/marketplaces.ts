import { ConflictError, ValidationError } from "../../errors/app-error.js";
import { assertNonEmpty, cloneRecord, systemClock, type EngineClock } from "./types.js";

/**
 * Marketplace adapter interface + registry with explicit connection states.
 *
 * Honesty rules:
 * - Capabilities are declared only where a real integration path exists.
 *   KDP and Payhip/Framer-template publishing are manual (no public
 *   publishing API is assumed); they can never claim `connected` API state.
 * - Missing credentials => `not_configured` with setup instructions.
 * - `connected` / `sandbox_verified` / `production_verified` require
 *   recorded verification evidence; the registry never fabricates a
 *   connection or auto-promotes state.
 */

export type MarketplaceId =
  | "kdp"
  | "etsy"
  | "gumroad"
  | "payhip"
  | "shopify"
  | "own_store"
  | "printful"
  | "printify"
  | "framer"
  | "affiliates";

export type MarketplaceConnectionState =
  | "not_configured"
  | "authorization_required"
  | "connected"
  | "read_only"
  | "manual_required"
  | "sandbox_verified"
  | "production_verified"
  | "error"
  | "restricted";

export interface MarketplaceCapabilities {
  /** Real API exists for creating/updating listings. */
  apiListing: boolean;
  /** Real API exists for reading orders/sales. */
  apiOrdersRead: boolean;
  /** Real API/webhook exists for payouts/reporting. */
  apiPayoutsRead: boolean;
  /** Publishing is a guided manual process (dashboard upload). */
  manualPublishing: boolean;
  /** Report files can be imported (CSV etc.). */
  reportImport: boolean;
}

export interface MarketplaceDefinition {
  id: MarketplaceId;
  displayName: string;
  capabilities: MarketplaceCapabilities;
  /** Credential env/config keys required for API connection (names only). */
  requiredCredentialKeys: string[];
  setupInstructions: string;
  /** True when this channel can never be API-connected for publishing. */
  manualOnly: boolean;
}

export const MARKETPLACE_DEFINITIONS: readonly MarketplaceDefinition[] = [
  {
    id: "kdp",
    displayName: "Amazon KDP",
    capabilities: { apiListing: false, apiOrdersRead: false, apiPayoutsRead: false, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: [],
    setupInstructions:
      "No public KDP publishing/reporting API. Owner publishes manually in the KDP dashboard using the guided package, then downloads royalty report CSVs for import and reconciliation.",
    manualOnly: true,
  },
  {
    id: "etsy",
    displayName: "Etsy",
    capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: true, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: ["ETSY_API_KEY", "ETSY_OAUTH_ACCESS_TOKEN", "ETSY_SHOP_ID"],
    setupInstructions:
      "Register an Etsy app, complete OAuth for the shop, and store the API key + access token in the secure credential flow. Digital listings also require shop policies and tax settings in Etsy.",
    manualOnly: false,
  },
  {
    id: "gumroad",
    displayName: "Gumroad",
    capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: true, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: ["GUMROAD_ACCESS_TOKEN"],
    setupInstructions:
      "Create a Gumroad application and generate an access token for the account; store it in the secure credential flow.",
    manualOnly: false,
  },
  {
    id: "payhip",
    displayName: "Payhip",
    capabilities: { apiListing: false, apiOrdersRead: false, apiPayoutsRead: false, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: [],
    setupInstructions:
      "Payhip product creation is dashboard-based for this integration; publish manually and import sales reports. Do not assume a listing API.",
    manualOnly: true,
  },
  {
    id: "shopify",
    displayName: "Shopify",
    capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: true, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: ["SHOPIFY_STORE_DOMAIN", "SHOPIFY_ADMIN_ACCESS_TOKEN"],
    setupInstructions:
      "Create a custom app in the Shopify store with product/order scopes and store the Admin API access token in the secure credential flow.",
    manualOnly: false,
  },
  {
    id: "own_store",
    displayName: "Own Store (TRINITY)",
    capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: true, manualPublishing: false, reportImport: false },
    requiredCredentialKeys: [],
    setupInstructions:
      "Internal storefront backed by the existing commerce ledger + Stripe checkout. Requires a verified Stripe price per product before checkout can be enabled (enforced by CommerceAndFinancialLedger).",
    manualOnly: false,
  },
  {
    id: "printful",
    displayName: "Printful",
    capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: false, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: ["PRINTFUL_API_TOKEN"],
    setupInstructions:
      "Generate a Printful API token for the store and store it in the secure credential flow. Fulfillment costs are charged per order; budget authorization applies.",
    manualOnly: false,
  },
  {
    id: "printify",
    displayName: "Printify",
    capabilities: { apiListing: true, apiOrdersRead: true, apiPayoutsRead: false, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: ["PRINTIFY_API_TOKEN", "PRINTIFY_SHOP_ID"],
    setupInstructions:
      "Generate a Printify personal access token, note the shop id, and store both in the secure credential flow.",
    manualOnly: false,
  },
  {
    id: "framer",
    displayName: "Framer Marketplace",
    capabilities: { apiListing: false, apiOrdersRead: false, apiPayoutsRead: false, manualPublishing: true, reportImport: false },
    requiredCredentialKeys: [],
    setupInstructions:
      "Framer template submission/review is a manual marketplace process. Prepare the template + listing assets and submit through the Framer dashboard.",
    manualOnly: true,
  },
  {
    id: "affiliates",
    displayName: "Affiliate Networks",
    capabilities: { apiListing: false, apiOrdersRead: false, apiPayoutsRead: false, manualPublishing: true, reportImport: true },
    requiredCredentialKeys: [],
    setupInstructions:
      "Join each affiliate program manually, obtain tracking links, disclose affiliate relationships in content, and import commission reports. Per-network APIs are only claimed after a specific network integration is verified.",
    manualOnly: true,
  },
];

const DEFINITION_BY_ID = new Map<MarketplaceId, MarketplaceDefinition>(
  MARKETPLACE_DEFINITIONS.map((d) => [d.id, d]),
);

export function getMarketplaceDefinition(id: MarketplaceId): MarketplaceDefinition {
  const found = DEFINITION_BY_ID.get(id);
  if (!found) throw new ValidationError(`Unknown marketplace: ${id}`);
  return cloneRecord(found);
}

export interface MarketplaceConnection {
  marketplaceId: MarketplaceId;
  workspaceId: string;
  businessId: string | null;
  state: MarketplaceConnectionState;
  /** Credential keys present (names only, never values). */
  presentCredentialKeys: string[];
  missingCredentialKeys: string[];
  setupInstructions: string;
  lastVerifiedAt: string | null;
  verificationEvidenceRef: string | null;
  lastError: string | null;
  updatedAt: string;
}

/**
 * Adapter contract a real marketplace integration must implement.
 * Implementations live in the integrations partition; this core only
 * defines the contract and state honesty rules.
 */
export interface MarketplaceAdapter {
  readonly marketplaceId: MarketplaceId;
  /** Must perform a real authenticated check; never return ok on faith. */
  verifyConnection(): Promise<{ ok: boolean; evidenceRef: string; error?: string }>;
  listListings?(): Promise<Array<{ externalId: string; title: string; status: string }>>;
  fetchOrders?(sinceIso: string): Promise<Array<{ externalId: string; totalMinor: number; currency: string; occurredAt: string }>>;
}

const VERIFIED_STATES: ReadonlySet<MarketplaceConnectionState> = new Set([
  "connected",
  "read_only",
  "sandbox_verified",
  "production_verified",
]);

export interface MarketplaceRegistrySnapshot {
  connections: MarketplaceConnection[];
}

export class MarketplaceRegistry {
  private readonly connections = new Map<string, MarketplaceConnection>();
  private readonly clock: EngineClock;

  public constructor(options?: { clock?: EngineClock }) {
    this.clock = options?.clock ?? systemClock;
  }

  private key(workspaceId: string, businessId: string | null, marketplaceId: MarketplaceId): string {
    return `${workspaceId}|${businessId ?? "-"}|${marketplaceId}`;
  }

  /**
   * Evaluate connection state from credential presence (names only).
   * Manual-only channels report manual_required; API channels without all
   * required credentials report not_configured with instructions. This
   * never claims a live connection — verification is a separate step.
   */
  public evaluate(input: {
    workspaceId: string;
    businessId?: string;
    marketplaceId: MarketplaceId;
    presentCredentialKeys?: string[];
    now?: Date;
  }): MarketplaceConnection {
    const definition = getMarketplaceDefinition(input.marketplaceId);
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const businessId = input.businessId?.trim() || null;
    const present = [...new Set((input.presentCredentialKeys ?? []).map((k) => k.trim()).filter(Boolean))];
    const missing = definition.requiredCredentialKeys.filter((k) => !present.includes(k));
    const existing = this.connections.get(this.key(workspaceId, businessId, input.marketplaceId));

    let state: MarketplaceConnectionState;
    if (definition.manualOnly) {
      state = "manual_required";
    } else if (missing.length > 0) {
      state = "not_configured";
    } else if (existing && VERIFIED_STATES.has(existing.state)) {
      state = existing.state; // keep verified state; re-verify explicitly to change
    } else {
      state = "authorization_required";
    }

    const connection: MarketplaceConnection = {
      marketplaceId: input.marketplaceId,
      workspaceId,
      businessId,
      state,
      presentCredentialKeys: present,
      missingCredentialKeys: missing,
      setupInstructions: definition.setupInstructions,
      lastVerifiedAt: existing?.lastVerifiedAt ?? null,
      verificationEvidenceRef: existing?.verificationEvidenceRef ?? null,
      lastError: existing?.lastError ?? null,
      updatedAt: (input.now ?? this.clock.now()).toISOString(),
    };
    this.connections.set(this.key(workspaceId, businessId, input.marketplaceId), connection);
    return cloneRecord(connection);
  }

  /**
   * Record a verification outcome from a real adapter check. Only a
   * successful check with evidence can move a channel to a verified
   * state; failures land in `error` with the reason preserved.
   */
  public recordVerification(input: {
    workspaceId: string;
    businessId?: string;
    marketplaceId: MarketplaceId;
    outcome: "connected" | "read_only" | "sandbox_verified" | "production_verified" | "error" | "restricted";
    evidenceRef: string;
    error?: string;
    now?: Date;
  }): MarketplaceConnection {
    const definition = getMarketplaceDefinition(input.marketplaceId);
    const workspaceId = assertNonEmpty(input.workspaceId, "workspaceId");
    const businessId = input.businessId?.trim() || null;
    const evidenceRef = assertNonEmpty(input.evidenceRef, "evidenceRef");
    if (definition.manualOnly && VERIFIED_STATES.has(input.outcome)) {
      throw new ConflictError(
        `${definition.displayName} is a manual channel; it cannot claim API state '${input.outcome}'. It remains manual_required.`,
      );
    }
    const existing = this.connections.get(this.key(workspaceId, businessId, input.marketplaceId));
    if (!existing) {
      throw new ConflictError("Evaluate the marketplace connection before recording verification");
    }
    if (VERIFIED_STATES.has(input.outcome) && existing.missingCredentialKeys.length > 0) {
      throw new ConflictError(
        `Cannot mark ${input.marketplaceId} as ${input.outcome}: missing credentials ${existing.missingCredentialKeys.join(", ")}`,
      );
    }
    const nowIso = (input.now ?? this.clock.now()).toISOString();
    const updated: MarketplaceConnection = {
      ...existing,
      state: input.outcome,
      lastVerifiedAt: VERIFIED_STATES.has(input.outcome) ? nowIso : existing.lastVerifiedAt,
      verificationEvidenceRef: evidenceRef,
      lastError: input.outcome === "error" ? (input.error?.trim() || "verification failed") : null,
      updatedAt: nowIso,
    };
    this.connections.set(this.key(workspaceId, businessId, input.marketplaceId), updated);
    return cloneRecord(updated);
  }

  public getConnection(
    workspaceId: string,
    marketplaceId: MarketplaceId,
    businessId?: string,
  ): MarketplaceConnection | null {
    const found = this.connections.get(
      this.key(workspaceId, businessId?.trim() || null, marketplaceId),
    );
    return found ? cloneRecord(found) : null;
  }

  public listConnections(workspaceId: string): MarketplaceConnection[] {
    return [...this.connections.values()]
      .filter((c) => c.workspaceId === workspaceId)
      .map((c) => cloneRecord(c));
  }

  public listDefinitions(): MarketplaceDefinition[] {
    return MARKETPLACE_DEFINITIONS.map((d) => cloneRecord(d));
  }

  /** True only for evidence-backed verified states. Manual != connected. */
  public isApiConnected(workspaceId: string, marketplaceId: MarketplaceId, businessId?: string): boolean {
    const connection = this.getConnection(workspaceId, marketplaceId, businessId);
    return connection !== null && VERIFIED_STATES.has(connection.state);
  }

  public snapshot(): MarketplaceRegistrySnapshot {
    return cloneRecord({ connections: [...this.connections.values()] });
  }

  public static restore(
    snapshot: MarketplaceRegistrySnapshot,
    options?: { clock?: EngineClock },
  ): MarketplaceRegistry {
    const registry = new MarketplaceRegistry(options);
    for (const connection of snapshot.connections) {
      registry.connections.set(
        registry.key(connection.workspaceId, connection.businessId, connection.marketplaceId),
        cloneRecord(connection),
      );
    }
    return registry;
  }
}
