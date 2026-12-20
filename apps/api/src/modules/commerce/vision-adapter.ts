import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import { assertSafeOutboundUrl } from "../security/outbound-url.js";
import {
  SHOWROOM_ROOMS,
  SHOWROOM_STYLES,
  type ShowroomRoomCategory,
  type ShowroomStyle,
  type ShowroomVisionProvider,
} from "./design-showroom.js";

/**
 * C-014 concrete vision adapter: OpenAI-compatible chat/completions with an
 * image_url part carrying the (metadata-stripped) photo data URL. Wired in
 * app.ts ONLY when OmniRoute is configured AND the operator-verified model
 * catalog contains a verified-free vision model — paid vision stays
 * fail-closed until a budget-reservation path is commissioned, so this
 * adapter can never spend silently. No photo is persisted here or logged;
 * upstream error bodies are never echoed (status only).
 */
export interface OmniRouteVisionConfig {
  baseUrl?: string;
  apiKey?: string;
  modelId?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class OmniRouteVisionAdapter implements ShowroomVisionProvider {
  public readonly providerId: string;
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly modelId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: OmniRouteVisionConfig) {
    this.baseUrl = config.baseUrl ? assertSafeOutboundUrl(config.baseUrl, "omniroute-vision") : undefined;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.modelId = config.modelId?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.providerId = `omniroute-vision:${this.modelId ?? "unconfigured"}`;
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey && this.modelId);
  }

  public async analyzeRoomPhoto(input: {
    photoDataUrl: string;
    currentRoom: ShowroomRoomCategory;
    notes?: string;
  }): Promise<{
    detectedRoom: ShowroomRoomCategory;
    detectedStyle: ShowroomStyle;
    suggestedPaletteIndex: number;
    lighting: string;
    materials: string[];
    reason: string;
  }> {
    if (!this.isConfigured()) {
      throw new PolicyBlockedError(
        "Vision provider is not commissioned/authorized; photo was NOT sent (fail-closed)",
        "TRANSPORT_UNCONFIGURED", 503,
      );
    }
    const prompt = [
      "Analyze this room photo for an interior-design showroom.",
      `Current room selection: ${input.currentRoom}.`,
      input.notes ? `Customer notes (PII-redacted): ${input.notes.slice(0, 500)}` : "",
      "Reply with ONLY a JSON object, no markdown:",
      `{"detectedRoom": one of ${JSON.stringify(SHOWROOM_ROOMS)},`,
      `"detectedStyle": one of ${JSON.stringify(SHOWROOM_STYLES)},`,
      '"suggestedPaletteIndex": integer 0-5, "lighting": short string,',
      '"materials": array of up to 8 short strings, "reason": short string}',
      "Do not identify people, read documents, or transcribe text visible in the photo.",
    ].filter(Boolean).join("\n");
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          model: this.modelId,
          temperature: 0,
          max_tokens: 500,
          messages: [{
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: input.photoDataUrl } },
            ],
          }],
        }),
      });
    } catch {
      throw new PolicyBlockedError(
        "Vision provider unreachable; photo analysis not performed (fail-closed)",
        "TRANSPORT_UNCONFIGURED", 503,
      );
    }
    if (!response.ok) {
      await response.text().catch(() => "");
      throw new PolicyBlockedError(
        `Vision provider rejected the request (HTTP ${response.status}); no analysis performed`,
        "TRANSPORT_UNCONFIGURED", 503,
      );
    }
    const payload = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    } | null;
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new ValidationError("Vision provider returned no analysis content");
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, "")) as Record<string, unknown>;
    } catch {
      throw new ValidationError("Vision provider returned non-JSON analysis");
    }
    return {
      detectedRoom: parsed.detectedRoom as ShowroomRoomCategory,
      detectedStyle: parsed.detectedStyle as ShowroomStyle,
      suggestedPaletteIndex: Number(parsed.suggestedPaletteIndex),
      lighting: String(parsed.lighting ?? ""),
      materials: Array.isArray(parsed.materials) ? parsed.materials.map(String) : [],
      reason: String(parsed.reason ?? ""),
    };
  }
}

