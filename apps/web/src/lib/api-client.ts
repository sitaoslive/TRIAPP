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
