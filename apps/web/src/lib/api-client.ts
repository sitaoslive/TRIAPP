import {
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  type HealthLiveResponse,
  type HealthReadyResponse,
} from "@triapp/contracts";

export interface LiveBackendProbe {
  live: HealthLiveResponse | null;
  ready: HealthReadyResponse | null;
  error: string | null;
}

export async function probeBackendHealth(apiBaseUrl: string): Promise<LiveBackendProbe> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  try {
    const [liveRes, readyRes] = await Promise.all([
      fetch(`${normalized}/health/live`, { cache: "no-store" }),
      fetch(`${normalized}/health/ready`, { cache: "no-store" }),
    ]);

    const liveJson = (await liveRes.json()) as unknown;
    const readyJson = (await readyRes.json()) as unknown;

    return {
      live: HealthLiveResponseSchema.parse(liveJson),
      ready: HealthReadyResponseSchema.parse(readyJson),
      error: null,
    };
  } catch (err) {
    return {
      live: null,
      ready: null,
      error: err instanceof Error ? err.message : "Backend API unreachable",
    };
  }
}

export interface CapabilitySnapshotResponse {
  capabilities: {
    generatedAt: string;
    database: { status: string; engine: string };
    coreAgents: Array<{ agentId: string; name: string; maxAutonomyLevel: number; maxCostCentsPerRun: number }>;
    mcpServers: Array<{ serverId: string; name: string; pinnedVersion: string; enabled: boolean }>;
    skills: { certified: number; experimental: number };
    externalProviders: Array<{ id: string; status: "configured" | "unconfigured_fail_closed" }>;
  };
}

export async function fetchCapabilitySnapshot(
  apiBaseUrl: string,
  workspaceId: string,
  bearerToken: string,
): Promise<CapabilitySnapshotResponse> {
  const normalized = apiBaseUrl.replace(/\/$/, "");
  const res = await fetch(
    `${normalized}/v1/capabilities?workspaceId=${encodeURIComponent(workspaceId)}`,
    {
      cache: "no-store",
      headers: {
        authorization: `Bearer ${bearerToken}`,
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Capability store request failed with HTTP ${res.status}`);
  }
  return (await res.json()) as CapabilitySnapshotResponse;
}
