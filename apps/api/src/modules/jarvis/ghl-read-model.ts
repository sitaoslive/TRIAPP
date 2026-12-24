/**
 * Jarvis GHL read model — live reads where GHL is configured, honest
 * labeled placeholders where it is not. Enhance-only over the existing
 * GhlAdapter read endpoints (contacts/pipelines/social/workflows) and
 * the GHL sync registry; no writes, no outbound, no invented numbers.
 *
 * Revenue is never read from GHL pipeline value: verified revenue stays
 * USD 0 (placeholder, labeled) until settled payments prove otherwise.
 * A failing section reports `unavailable` with the adapter's error —
 * the whole card never 500s and never dresses stale data as live.
 */

export interface GhlReadAdapterLike {
  isConfigured(): boolean;
  searchContacts(input?: { query?: string; limit?: number }): Promise<unknown[]>;
  listPipelines(): Promise<Array<{ id: string; name?: string | undefined }>>;
  listSocialAccounts(): Promise<unknown[]>;
  listWorkflows(): Promise<unknown[]>;
}

export type GhlSectionState = "live" | "not_configured" | "unavailable";

export interface GhlReadSection {
  state: GhlSectionState;
  count: number | null;
  detail: string;
}

export interface GhlReadModel {
  source: "ghl_live_reads" | "ghl_not_configured_placeholder";
  configured: boolean;
  checkedAt: string;
  contacts: GhlReadSection & { sampledLimit: number };
  pipelines: GhlReadSection & { names: string[] };
  socialAccounts: GhlReadSection;
  workflows: GhlReadSection;
  syncRecords: { count: number; detail: string };
  revenue: {
    verifiedRevenueUsd: 0;
    state: "placeholder_labeled";
    countsOnly: "verified_settled";
    detail: string;
  };
  productionGo: false;
}

const CONTACT_SAMPLE_LIMIT = 100;

async function section<T>(
  configured: boolean,
  read: () => Promise<T>,
  describe: (value: T) => { count: number; detail: string },
): Promise<GhlReadSection> {
  if (!configured) {
    return { state: "not_configured", count: null,
      detail: "GHL_API_KEY / GHL_LOCATION_ID not configured on this service (fail-closed)" };
  }
  try {
    const { count, detail } = describe(await read());
    return { state: "live", count, detail };
  } catch (error) {
    return { state: "unavailable", count: null,
      detail: error instanceof Error ? error.message : "GHL read failed" };
  }
}

export async function ghlReadModel(input: {
  adapter?: GhlReadAdapterLike | undefined;
  syncRecordCount: number;
  now?: Date;
}): Promise<GhlReadModel> {
  const adapter = input.adapter;
  const configured = Boolean(adapter?.isConfigured());
  const contacts = await section(configured,
    () => adapter!.searchContacts({ limit: CONTACT_SAMPLE_LIMIT }),
    (rows) => ({
      count: rows.length,
      detail: rows.length >= CONTACT_SAMPLE_LIMIT
        ? `sampled first ${CONTACT_SAMPLE_LIMIT} contacts (not a total)`
        : "contacts returned by GHL search",
    }));
  let pipelineNames: string[] = [];
  const pipelines = await section(configured,
    () => adapter!.listPipelines(),
    (rows) => {
      pipelineNames = rows.map((p) => p.name ?? p.id).slice(0, 10);
      return { count: rows.length, detail: "opportunity pipelines in the location" };
    });
  const socialAccounts = await section(configured,
    () => adapter!.listSocialAccounts(),
    (rows) => ({ count: rows.length, detail: "Social Planner accounts connected" }));
  const workflows = await section(configured,
    () => adapter!.listWorkflows(),
    (rows) => ({ count: rows.length, detail: "workflows visible via API (Automation enablement is separate)" }));
  return {
    source: configured ? "ghl_live_reads" : "ghl_not_configured_placeholder",
    configured,
    checkedAt: (input.now ?? new Date()).toISOString(),
    contacts: { ...contacts, sampledLimit: CONTACT_SAMPLE_LIMIT },
    pipelines: { ...pipelines, names: pipelineNames },
    socialAccounts,
    workflows,
    syncRecords: {
      count: input.syncRecordCount,
      detail: "TRIAPP↔GHL sync mappings registered for this workspace",
    },
    revenue: {
      verifiedRevenueUsd: 0,
      state: "placeholder_labeled",
      countsOnly: "verified_settled",
      detail: "Placeholder $0: pipeline value is not revenue. Counts only settled payments; first verified sale closes this.",
    },
    productionGo: false,
  };
}
