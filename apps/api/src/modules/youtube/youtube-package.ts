import { createHash } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import {
  isValidYouTubeRightsEvidence,
  type AssetLicenseType,
  type YouTubeRightsEvidence,
} from "./youtube-business-engine.js";

/**
 * Layer 8 — YouTube upload-ready package builder proof (blueprint §11).
 *
 * Builds an original script / storyboard / metadata / chapters / SRT+VTT
 * package from a synthetic source, locally and deterministically. Rights
 * and disclosure checks fail closed: unauthorized clips and reused content
 * without substantive original commentary are blocked, missing asset-level
 * rights evidence blocks, and synthetic/altered content without disclosure
 * blocks. The package is explicitly NOT uploaded: no OAuth, no network,
 * analytics UNKNOWN, verified revenue 0.
 */

export const YOUTUBE_PACKAGE_VERSION = "youtube-upload-ready-package-v1-20261222";

const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

export interface YouTubeSegmentInput {
  startSec: number;
  endSec: number;
  chapterTitle: string;
  narration: string;
  visualDirection: string;
  licenseType: AssetLicenseType;
  rightsEvidence?: YouTubeRightsEvidence;
  /** True when the segment reuses third-party content. */
  reusedContent?: boolean;
  /** Substantive original commentary/educational value added over reused content. */
  substantiveOriginalCommentary?: boolean;
  /** Realistic synthetic/altered content (AI voice, generated visuals, ...). */
  syntheticOrAltered?: boolean;
}

export interface YouTubePackageInput {
  title: string;
  description: string;
  tags: string[];
  language: string;
  /** Disclosure statement shown to viewers; required when any segment is synthetic/altered. */
  syntheticDisclosure?: string;
  segments: YouTubeSegmentInput[];
  generatedAt: string;
}

export interface YouTubePackageFile {
  filename: string;
  content: string;
  sha256: string;
  sizeBytes: number;
}

export interface YouTubePackageResult {
  status: "UPLOAD_READY_PACKAGE_NOT_UPLOADED" | "BLOCKED_FAIL_CLOSED";
  labels: ["DRAFT", "SYNTHETIC"];
  uploaded: false;
  oauth: "NOT_USED";
  analytics: "UNKNOWN";
  verifiedRevenueCents: 0;
  blockReasons: string[];
  files: YouTubePackageFile[];
  manifest: Record<string, unknown> | null;
  manifestSha256: string | null;
}

function formatTimestamp(totalSec: number, separator: "," | "."): string {
  const ms = Math.round((totalSec - Math.floor(totalSec)) * 1000);
  const whole = Math.floor(totalSec);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(ms, 3)}`;
}

function formatChapterTime(totalSec: number): string {
  const whole = Math.floor(totalSec);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

const MISLEADING_CLAIM_PATTERNS = [
  /guaranteed (income|revenue|views|viral)/i,
  /make \$?\d+ (per|a) (day|week|month) guaranteed/i,
  /100% (viral|monetized|approved)/i,
];

export function buildYouTubeUploadReadyPackage(input: YouTubePackageInput): YouTubePackageResult {
  if (!input.title.trim() || !input.description.trim() || !input.language.trim()) {
    throw new ValidationError("youtube package requires title, description and language");
  }
  if (input.segments.length === 0) {
    throw new ValidationError("youtube package requires at least one segment");
  }

  const blockReasons: string[] = [];
  const segments = [...input.segments].sort((a, b) => a.startSec - b.startSec);

  for (const pattern of MISLEADING_CLAIM_PATTERNS) {
    if (pattern.test(input.title) || pattern.test(input.description)) {
      blockReasons.push(`misleading claim in metadata matches ${pattern.source}; titles/descriptions must be accurate`);
    }
  }
  if (input.title.trim().length > 100) {
    blockReasons.push(`title is ${input.title.trim().length} chars; YouTube limit is 100`);
  }

  let previousEnd = 0;
  segments.forEach((segment, index) => {
    const label = `segment ${index + 1} (${segment.chapterTitle || "untitled"})`;
    if (!segment.chapterTitle.trim() || !segment.narration.trim() || !segment.visualDirection.trim()) {
      blockReasons.push(`${label}: chapterTitle, narration and visualDirection are required`);
    }
    if (segment.endSec <= segment.startSec) {
      blockReasons.push(`${label}: endSec ${segment.endSec} must exceed startSec ${segment.startSec}`);
    }
    if (index === 0 && segment.startSec !== 0) {
      blockReasons.push(`${label}: first chapter must start at 0:00 for YouTube chapters, got ${segment.startSec}s`);
    }
    if (segment.startSec < previousEnd) {
      blockReasons.push(`${label}: overlaps previous segment (starts ${segment.startSec}s < previous end ${previousEnd}s)`);
    }
    previousEnd = Math.max(previousEnd, segment.endSec);

    if (segment.licenseType === "unauthorized_viral_clip") {
      blockReasons.push(
        `${label}: unauthorized viral clip is prohibited (rights validation, blueprint §11); ` +
          "only original or licensed sources with asset-level evidence may be packaged",
      );
    } else if (!isValidYouTubeRightsEvidence(segment.rightsEvidence)) {
      blockReasons.push(
        `${label}: asset-level rights evidence missing/invalid for licenseType=${segment.licenseType}; ` +
          "a caller-provided license label alone never validates rights",
      );
    }
    if (segment.reusedContent && !segment.substantiveOriginalCommentary) {
      blockReasons.push(
        `${label}: reused content without substantive original commentary is blocked ` +
          "(reused-content policy risk; original value must be documented)",
      );
    }
  });

  const anySynthetic = segments.some((segment) => segment.syntheticOrAltered);
  if (anySynthetic && !input.syntheticDisclosure?.trim()) {
    blockReasons.push(
      "synthetic/altered content present but no viewer disclosure statement supplied; disclosure is required",
    );
  }
  if (segments.length < 3) {
    blockReasons.push(`only ${segments.length} chapter(s); YouTube chapters require at least 3 timestamps`);
  }

  const base = {
    labels: ["DRAFT", "SYNTHETIC"] as ["DRAFT", "SYNTHETIC"],
    uploaded: false as const,
    oauth: "NOT_USED" as const,
    analytics: "UNKNOWN" as const,
    verifiedRevenueCents: 0 as const,
  };
  if (blockReasons.length > 0) {
    return {
      ...base,
      status: "BLOCKED_FAIL_CLOSED",
      blockReasons,
      files: [],
      manifest: null,
      manifestSha256: null,
    };
  }

  const chapters = segments
    .map((segment) => `${formatChapterTime(segment.startSec)} ${segment.chapterTitle.trim()}`)
    .join("\n");
  const script = [
    `# Script — ${input.title.trim()}`,
    "",
    "DRAFT / SYNTHETIC original script generated locally. Not recorded, not uploaded.",
    "",
    ...segments.flatMap((segment, index) => [
      `## ${index + 1}. ${segment.chapterTitle.trim()} (${formatChapterTime(segment.startSec)}-${formatChapterTime(segment.endSec)})`,
      "",
      segment.narration.trim(),
      "",
    ]),
  ].join("\n");
  const storyboard = [
    `# Storyboard — ${input.title.trim()}`,
    "",
    "DRAFT / SYNTHETIC. Keyframes must be approved before any costly motion generation.",
    "",
    "| # | Time | Visual direction | Rights |",
    "|---|---|---|---|",
    ...segments.map(
      (segment, index) =>
        `| ${index + 1} | ${formatChapterTime(segment.startSec)}-${formatChapterTime(segment.endSec)} | ` +
        `${segment.visualDirection.trim().replace(/\|/g, "/")} | ${segment.licenseType} |`,
    ),
    "",
  ].join("\n");
  const description = [
    input.description.trim(),
    "",
    "Chapters:",
    chapters,
    ...(anySynthetic ? ["", `Disclosure: ${input.syntheticDisclosure?.trim()}`] : []),
    "",
  ].join("\n");
  const metadata = `${JSON.stringify(
    {
      title: input.title.trim(),
      description,
      tags: input.tags.map((tag) => tag.trim()).filter(Boolean),
      language: input.language.trim(),
      categoryNote: "Owner selects category/visibility in YouTube Studio during manual upload.",
      syntheticDisclosure: anySynthetic ? input.syntheticDisclosure?.trim() : null,
      chapters: segments.map((segment) => ({
        startSec: segment.startSec,
        title: segment.chapterTitle.trim(),
      })),
    },
    null,
    2,
  )}\n`;
  const srt = `${segments
    .map(
      (segment, index) =>
        `${index + 1}\n${formatTimestamp(segment.startSec, ",")} --> ${formatTimestamp(segment.endSec, ",")}\n${segment.narration.trim()}`,
    )
    .join("\n\n")}\n`;
  const vtt = `WEBVTT\n\n${segments
    .map(
      (segment) =>
        `${formatTimestamp(segment.startSec, ".")} --> ${formatTimestamp(segment.endSec, ".")}\n${segment.narration.trim()}`,
    )
    .join("\n\n")}\n`;
  const rightsLedger = `${JSON.stringify(
    {
      version: YOUTUBE_PACKAGE_VERSION,
      segments: segments.map((segment, index) => ({
        segment: index + 1,
        chapterTitle: segment.chapterTitle.trim(),
        licenseType: segment.licenseType,
        rightsEvidenceSha256: segment.rightsEvidence?.evidenceSha256,
        provenanceSource: segment.rightsEvidence?.provenanceSource,
        verifiedBy: segment.rightsEvidence?.verifiedBy,
        reusedContent: Boolean(segment.reusedContent),
        substantiveOriginalCommentary: Boolean(segment.substantiveOriginalCommentary),
        syntheticOrAltered: Boolean(segment.syntheticOrAltered),
      })),
    },
    null,
    2,
  )}\n`;

  const files: YouTubePackageFile[] = [
    ["script.md", script],
    ["storyboard.md", storyboard],
    ["metadata.json", metadata],
    ["chapters.txt", `${chapters}\n`],
    ["subtitles.srt", srt],
    ["subtitles.vtt", vtt],
    ["rights-ledger.json", rightsLedger],
  ].map(([filename, content]) => ({
    filename: filename as string,
    content: content as string,
    sha256: sha256Hex(content as string),
    sizeBytes: Buffer.byteLength(content as string, "utf8"),
  }));

  const manifest: Record<string, unknown> = {
    kind: "youtube-upload-ready-package",
    version: YOUTUBE_PACKAGE_VERSION,
    labels: ["DRAFT", "SYNTHETIC"],
    status: "UPLOAD_READY_PACKAGE_NOT_UPLOADED",
    uploaded: false,
    oauth: "NOT_USED",
    analytics: "UNKNOWN",
    verifiedRevenueCents: 0,
    generatedAt: input.generatedAt,
    title: input.title.trim(),
    durationSec: segments.at(-1)?.endSec,
    files: files.map(({ filename, sha256, sizeBytes }) => ({ filename, sha256, sizeBytes })),
    manualUploadChecklist: [
      "Owner reviews final rendered master (this package contains no video master).",
      "Owner uploads via YouTube Studio or scoped OAuth they authorize; record real video ID and readback.",
      "Confirm synthetic-content disclosure toggle matches metadata.json before publishing.",
      "Keep scheduled/private/unlisted/published states distinct; scheduled is not published.",
      "Analytics and revenue stay UNKNOWN/0 until actual platform reports exist.",
    ],
    ownerGates: [
      "channel/OAuth authorization before any upload",
      "owner approval of final master and thumbnail",
      "publishing authorization (nothing is uploaded by this builder)",
    ],
  };
  return {
    ...base,
    status: "UPLOAD_READY_PACKAGE_NOT_UPLOADED",
    blockReasons: [],
    files,
    manifest,
    manifestSha256: sha256Hex(JSON.stringify(manifest)),
  };
}
