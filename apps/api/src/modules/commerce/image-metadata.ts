import { ValidationError } from "../../errors/app-error.js";

/**
 * C-014 kiosk privacy: strip embedded metadata (EXIF GPS, XMP, text chunks)
 * before a photo leaves the server, and verify magic bytes match the
 * declared MIME type. Pure byte surgery, no re-encode: JPEG APP1/COM
 * segments, PNG eXIf/tEXt/iTXt/zTXt chunks, WebP EXIF/XMP chunks.
 * Returns the sanitized data URL plus whether anything was removed.
 */
export function stripImageMetadata(
  photoDataUrl: string,
): { photoDataUrl: string; metadataStripped: boolean; mimeType: string } {
  const m = photoDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new ValidationError("photoDataUrl must be a JPEG/PNG/WebP data URL");
  const mimeType = m[1]!;
  const bytes = Buffer.from(m[2]!, "base64");
  let out: Buffer;
  if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      throw new ValidationError("photo bytes do not match declared image/jpeg");
    }
    out = stripJpeg(bytes);
  } else if (mimeType === "image/png") {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) {
      throw new ValidationError("photo bytes do not match declared image/png");
    }
    out = stripPng(bytes);
  } else {
    if (bytes.length < 12 || bytes.toString("ascii", 0, 4) !== "RIFF" ||
        bytes.toString("ascii", 8, 12) !== "WEBP") {
      throw new ValidationError("photo bytes do not match declared image/webp");
    }
    out = stripWebp(bytes);
  }
  return {
    photoDataUrl: `data:${mimeType};base64,${out.toString("base64")}`,
    metadataStripped: out.length !== bytes.length,
    mimeType,
  };
}

function stripJpeg(bytes: Buffer): Buffer {
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1]!;
    if (marker === 0xda) { parts.push(bytes.subarray(i)); return Buffer.concat(parts); } // SOS: rest is scan data
    const len = bytes.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > bytes.length) break;
    // Drop APP1 (EXIF/XMP) and COM; keep APP0/JFIF and coding segments.
    if (marker !== 0xe1 && marker !== 0xfe) parts.push(bytes.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  parts.push(bytes.subarray(i));
  return Buffer.concat(parts);
}

function stripPng(bytes: Buffer): Buffer {
  const drop = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
  const parts: Buffer[] = [bytes.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const len = bytes.readUInt32BE(i);
    const type = bytes.toString("ascii", i + 4, i + 8);
    const end = i + 12 + len;
    if (end > bytes.length) break;
    if (!drop.has(type)) parts.push(bytes.subarray(i, end));
    i = end;
    if (type === "IEND") break;
  }
  return Buffer.concat(parts);
}

function stripWebp(bytes: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = bytes.toString("ascii", i, i + 4);
    const len = bytes.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (end > bytes.length) break;
    if (type !== "EXIF" && type !== "XMP ") chunks.push(bytes.subarray(i, end));
    i = end;
  }
  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), ...chunks]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}
