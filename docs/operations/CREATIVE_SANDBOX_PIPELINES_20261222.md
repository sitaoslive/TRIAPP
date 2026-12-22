# Creative Sandbox Pipelines — Layer 8 (2026-12-22)

Status: **sandbox verified, DRAFT/SYNTHETIC only. Production NO-GO, revenue
USD 0, live-verified 0%.** Nothing was published, uploaded, spent, or sent
outbound. No external APIs, paid generation, OAuth, or credentials were
used. Generated binaries are produced in tmp by tests and are **not**
committed to git.

Authorization: owner 2026-12-22 11:29 America/Bogota "Launch all
fully-automatic layers in sequence, push + PR + merge only if CI green"
(checkout as-is; nothing deployed/published/spent) + 12:09 "continue".
Branch `trinity-omni/auto-creative-sandbox-20261222` from main `8856a58`.
Blueprint: `TRIAPP_OMNI_Master_Audit_and_Autonomous_Revenue_Blueprint`
§10–§12.

## Reused modules (enhance, never duplicate)

- `cinema/creative-qa.ts` — §10.2 rubric (`creative-qa-rubric-v1-blueprint-10.2`,
  premium 92 / flagship 97, critical defects, evaluator ≠ producer).
- `cinema/brand-tokens.ts` — Trinity/client brand-token validation.
- `youtube/youtube-business-engine.ts` — asset-license types and the
  asset-level rights-evidence check (now exported as
  `isValidYouTubeRightsEvidence` and shared with the package builder).
- `revenue-engine/kdp.ts` — specs, print-preflight math, rights screen,
  AI disclosure, stage gates, `manual_required` publishing package.
- `revenue-engine/kdp-pdf.ts` — actual-bytes preflight
  (`kdp-byte-preflight-v1`); enhanced to recognise Type3 CharProcs glyph
  streams as embedded-by-construction (absent CharProcs still fails).
- `revenue-engine/digital-products.ts` — product/files/claims-vs-actuals
  registration with format honesty.

New: `cinema/creative-sandbox.ts`, `youtube/youtube-package.ts`,
`revenue-engine/kdp-sandbox.ts`, tests in
`apps/api/test/auto-creative-sandbox.test.ts` (13 tests).

## 1. Creative pipeline (§10)

Deterministic local generation in pure TypeScript: SVG master + PNG raster
(encoded byte-by-byte, CRC + IDAT inflate decode-checked). Brand usage is
extracted from the generated SVG bytes and validated against the active
brand profile; QA runs the §10.2 rubric with producer/evaluator separation
and rights/provenance linkage. A package manifest (hashes, provenance,
DRAFT/SYNTHETIC labels, NOT_PUBLISHED) is produced **only** when QA
passes; the score is recorded as rubric output, explicitly not a quality
or premium claim.

Negative proofs (all fail closed, no package): off-palette brand colour
`#00FF00`, missing rights record (`rights_provenance_not_linked`),
evaluator == producer (throws), corrupted PNG bytes
(`corrupted_asset_or_decode_failure` + hash mismatch), critical defect at
score 95, and score 88 below the 92 premium threshold.

## 2. YouTube upload-ready package (§11)

From a synthetic original source: `script.md`, `storyboard.md`,
`metadata.json` (title/description/tags/chapters/disclosure),
`chapters.txt` (first chapter 00:00), `subtitles.srt`, `subtitles.vtt`,
`rights-ledger.json`, plus a hashed manifest. Status is
`UPLOAD_READY_PACKAGE_NOT_UPLOADED`; `oauth: NOT_USED`,
`analytics: UNKNOWN`, verified revenue 0. The package contains no video
master and uploads nothing.

Negative proofs: `unauthorized_viral_clip` segment blocked; reused
content without substantive original commentary blocked; missing
asset-level rights evidence blocked (a license label alone never
validates); synthetic content without a disclosure statement blocked;
misleading guaranteed-viral/income metadata blocked.

## 3. KDP + digital product (§12)

Actual interior (24 pages, 8.5×11in trim + 0.125in bleed → 8.625×11.25in
pages, TrimBox/BleedBox, single-sided blank backs, 10 original seeded
line-art plates) and full-wrap cover (back + blank spine under 79 pages +
front) PDFs are generated locally with correct xref tables and FlateDecode
streams. Text uses an original deterministic Type3 stroke font (3×5 grid
glyphs as in-file CharProcs, uppercase-only) — embedded by construction
and honestly a sandbox draft font, not a commercial typeface. Both files
pass `kdp-byte-preflight-v1` (page count/size, trim/bleed, embedded font,
blank backs, duplicate detection) and drive the existing `KdpEngine`
stage gates to a `manual_required` package. `asin: null`,
`royaltyClaim: NOT_CLAIMED` (the engine quote is an internal schedule
estimate, never a royalty claim), `published: false`.

Digital product: STORE-method ZIP (`interior.pdf`, watermarked
`preview.svg`, `LICENSE.txt`, `manifest.json`) CRC-verified from actual
bytes, registered in `DigitalProductFactory` as a sample with
claims-vs-verified-actuals (24 pages) — publish-ready stays blocked for
synthetic products. Entitlement metadata is ready
(`signed_expiring_link_after_verified_purchase`) with `linkIssued: false`.

Negative proofs: wrong-trim (6×9in) interior rejected against 8.5×11in
expectations; truncated/corrupt PDF rejected; metadata-only package
(role/name/hash without bytes) rejected by the engine; corrupted ZIP
entry fails CRC verification.

Manual guided publish checklist (also returned by the pipeline): owner
reviews rendered previews page by page (structural preflight is not
visual proof); confirms trim/bleed/spine/paper in the KDP calculator;
answers AI-content disclosure as declared; uploads manually in KDP;
orders a physical proof if authorized; records the real ASIN only after
KDP assigns it; royalties stay NOT_CLAIMED until actual reports/payouts;
digital delivery only via verified entitlement + signed expiring link.

## Limits and owner gates

- Taste/quality: no premium or flagship claim without the owner gold-set
  calibration (§10.2); rubric scores are engineering targets.
- Paid generation: any external model/image/video/voice route needs a
  separate budget authorization (USD 5/day prepaid ceiling, reserve
  before call) — none was used here.
- Publishing: creative distribution, YouTube upload (channel/OAuth +
  final-master approval), and KDP publication are owner actions; this
  layer only prepares checked draft packages.
- Print: structural preflight does not replace rendered-preview review or
  a physical proof copy; the sandbox stroke font must be replaced by a
  licensed production typeface for a real book.
- Revenue USD 0; production NO-GO; live-verified 0%.
