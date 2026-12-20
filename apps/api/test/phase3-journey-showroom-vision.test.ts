import { describe, expect, it, vi } from "vitest";
import { DesignShowroomService } from "../src/modules/commerce/design-showroom.js";
import { stripImageMetadata } from "../src/modules/commerce/image-metadata.js";
import { OmniRouteVisionAdapter } from "../src/modules/commerce/vision-adapter.js";

/**
 * D-013 journey (split by domain): C-014 photo analysis actually sends the
 * (metadata-stripped, notes-redacted) image to the vision adapter, and
 * fails closed at every missing gate. Synthetic image bytes only.
 */
function jpegWithExif(): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const exifPayload = Buffer.from("Exif\0\0GPSDATA-SECRET-LOCATION", "latin1");
  const app1 = Buffer.alloc(4 + exifPayload.length);
  app1[0] = 0xff; app1[1] = 0xe1;
  app1.writeUInt16BE(exifPayload.length + 2, 2);
  exifPayload.copy(app1, 4);
  const sosAndScan = Buffer.from([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0x11, 0x22, 0xff, 0xd9]);
  return Buffer.concat([soi, app1, sosAndScan]);
}

function pngWithText(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    return out;
  };
  return Buffer.concat([
    sig,
    chunk("tEXt", Buffer.from("Comment\0owner-home-address", "latin1")),
    chunk("IDAT", Buffer.from([1, 2, 3])),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const dataUrl = (mime: string, bytes: Buffer) =>
  `data:${mime};base64,${bytes.toString("base64")}`;

describe("PHASE3 journey: showroom vision + kiosk privacy (C-014)", () => {
  it("strips EXIF/text metadata and rejects MIME-spoofed bytes", () => {
    const jpeg = stripImageMetadata(dataUrl("image/jpeg", jpegWithExif()));
    expect(jpeg.metadataStripped).toBe(true);
    expect(Buffer.from(jpeg.photoDataUrl.split(",")[1]!, "base64").toString("latin1"))
      .not.toContain("GPSDATA");
    const png = stripImageMetadata(dataUrl("image/png", pngWithText()));
    expect(png.metadataStripped).toBe(true);
    expect(Buffer.from(png.photoDataUrl.split(",")[1]!, "base64").toString("latin1"))
      .not.toContain("owner-home-address");
    expect(() => stripImageMetadata(dataUrl("image/png", jpegWithExif())))
      .toThrow(/do not match/);
  });

  it("adapter sends the image to chat/completions and parses strict JSON", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        detectedRoom: "Comedor", detectedStyle: "Minimalista",
        suggestedPaletteIndex: 1, lighting: "clara", materials: ["roble"], reason: "ok",
      }) } }],
    }), { status: 200 }));
    const adapter = new OmniRouteVisionAdapter({
      baseUrl: "https://vision.example.com/v1", apiKey: "synthetic-key",
      modelId: "vision-free-1", fetchImpl: fetchImpl as never,
    });
    const svc = new DesignShowroomService({
      db: {} as never, workspaces: {} as never, outbox: {} as never,
      unifiedCommercial: {} as never, commerce: {} as never, visionProvider: adapter,
    });
    const analysis = await svc.analyzeRoomPhoto({
      currentRoom: "Sala",
      photoDataUrl: dataUrl("image/jpeg", jpegWithExif()),
      notes: "llamar al 300 123 4567 o escribir a cliente@example.com",
      consentGranted: true,
    });
    expect(analysis).toMatchObject({
      source: "authorized_vision_provider",
      visionProviderId: "omniroute-vision:vision-free-1",
      photoStored: false,
      retention: "none_ephemeral_provider_only",
      metadataStripped: true,
    });
    expect(analysis.notesRedactedCategories).toEqual(
      expect.arrayContaining(["phone", "email"]),
    );
    const sent = JSON.parse(String((fetchImpl.mock.calls[0] as unknown[])[1] &&
      ((fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit).body)) as {
      model: string;
      messages: Array<{ content: Array<{ type: string; text?: string; image_url?: { url: string } }> }>;
    };
    expect(sent.model).toBe("vision-free-1");
    const imagePart = sent.messages[0]!.content.find((c) => c.type === "image_url");
    expect(imagePart?.image_url?.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(Buffer.from(imagePart!.image_url!.url.split(",")[1]!, "base64").toString("latin1"))
      .not.toContain("GPSDATA");
    const textPart = sent.messages[0]!.content.find((c) => c.type === "text")?.text ?? "";
    expect(textPart).not.toContain("300 123 4567");
    expect(textPart).not.toContain("cliente@example.com");
    expect(textPart).toContain("[REDACTED:");
  });

  it("fails closed: no consent, unconfigured adapter, upstream error", async () => {
    const unconfigured = new OmniRouteVisionAdapter({});
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.analyzeRoomPhoto({
      photoDataUrl: dataUrl("image/jpeg", jpegWithExif()), currentRoom: "Sala",
    })).rejects.toThrow(/NOT sent/);

    const failing = new OmniRouteVisionAdapter({
      baseUrl: "https://vision.example.com/v1", apiKey: "synthetic-key",
      modelId: "vision-free-1",
      fetchImpl: (async () => new Response("upstream secret detail", { status: 502 })) as never,
    });
    await expect(failing.analyzeRoomPhoto({
      photoDataUrl: dataUrl("image/jpeg", jpegWithExif()), currentRoom: "Sala",
    })).rejects.toThrow(/HTTP 502/);
    await expect(failing.analyzeRoomPhoto({
      photoDataUrl: dataUrl("image/jpeg", jpegWithExif()), currentRoom: "Sala",
    })).rejects.not.toThrow(/secret detail/);
  });
});
