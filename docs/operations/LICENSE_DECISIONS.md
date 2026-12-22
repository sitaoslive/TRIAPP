# License Decisions — AltoRank / Sellbird / ACA (2026-12-22)

Engineering decision support, **not legal advice**. Counsel review is
recommended before any commercial launch relying on these records.
Official sources checked 2026-12-22. Upstreams audited read-only at
pinned SHAs, never executed or vendored; Trinity capability is
independently developed (zero copied upstream code — enforced by
`verifyZeroCopiedUpstreamCode` and SENTINEL catalogue gates in
`apps/api/src/modules/ventures/license-decisions.ts`).

## Decisions (owner-signed 2026-12-22)

| Upstream | License | Pinned | Recommended decision | Why |
|---|---|---|---|---|
| AltoRank | AGPL-3.0-only | `6cf37f1` | `approved_independent` | No dual/commercial AGPL-exemption license published. Hosted Managed €69/mo / Agency €199/mo (SUPALABS SRL, excl. VAT) buys hosting/API, not an exemption. Independent SEO capability already built; €0, lowest risk. |
| Sellbird | AGPL-3.0-only (since 0.4.0) | `b9787e4` | `approved_independent` | No commercial license published; hosted early-access, pricing undisclosed (Voyage Studios LLC). Independent sales/compliance capability built, outbound disabled. Revisit hosted when pricing publishes and outreach is authorized. |
| ACA platform | FSL-1.1-ALv2 | `c14cbc1` | `approved_commercial` (subscriber) or FSL-internal | Internal/agency/client-campaign use allowed; competing hosted resale prohibited; Apache 2.0 two years after each release. Hosted Operator $67/mo, White-label $297/mo. |
| ReverseBusiness | MIT | `dfd7d81` | `approved_independent` (recorded) | Permissive; methodology reference, own adapter, attribution preserved. |
| ACA skills | MIT | `e505001` | `approved_independent` (recorded) | Permissive; 27 skills verified, registry/concepts only. |
| Marketing Skills | MIT | `90606af` | `approved_independent` (recorded) | Permissive; registry/concepts only. |

## Options matrix (per AGPL upstream)

1. **Independent-only (current, recommended):** cost 0, lowest risk,
   effort already done. No AGPL obligations triggered by Trinity code.
2. **AGPL separate service with Corresponding Source:** only if upstream
   features become essential; §13 source offer + notices, compliance burden.
3. **Commercial/hosted subscription:** AltoRank €69–199/mo known;
   Sellbird unknown/early access. Neither sells an AGPL exemption (published).
4. **Drop upstream:** unnecessary given independent implementation.

Never self-host a modified AltoRank/Sellbird as a closed network
service. Do not use pre-0.4.0 MIT-era Sellbird/Harvey code to evade
current posture without provenance legal review.

## Enforcement (implemented)

- State machine: `awaiting_license_review → approved_independent |
  approved_agpl_service | approved_commercial | rejected`.
- Transitions require a **human** approver, date, rationale, review-by
  date. Agent actors are rejected — agents cannot self-approve.
- SENTINEL blocks catalogue services tied to unapproved upstreams.
- Adapter enablement requires a recorded decision matching the mode.
- `GET /v1/ventures/license-decisions` exposes registry + effective state.

## Owner sign-off record (signed 2026-12-22 10:55 America/Bogota)

Verbatim: "I sign: AltoRank and Sellbird approved_independent, ACA
subscriber/FSL-internal". Recorded in code as
`SIGNED_LICENSE_DECISIONS` (`license-decisions.ts`), approver `owner`:

```json
[
  { "upstreamId": "altorank", "decision": "approved_independent",
    "approver": "owner", "decidedAt": "2026-12-22",
    "rationale": "Recommended option; no dual/commercial AGPL license published; independent implementation only, upstream AGPL adapters remain disabled; counsel review required before commercial launch.",
    "counselReviewed": false, "reviewBy": "2027-06-22" },
  { "upstreamId": "sellbird", "decision": "approved_independent",
    "approver": "owner", "decidedAt": "2026-12-22",
    "rationale": "Recommended option; no dual/commercial AGPL license published; independent implementation only, upstream AGPL adapters remain disabled; counsel review required before commercial launch.",
    "counselReviewed": false, "reviewBy": "2027-06-22" },
  { "upstreamId": "aca-platform", "decision": "approved_commercial",
    "approver": "owner", "decidedAt": "2026-12-22",
    "rationale": "Subscriber/FSL-internal: hosted subscriber and/or FSL-internal own/client campaigns; competing hosted resale prohibited; counsel review required before commercial launch.",
    "counselReviewed": false, "reviewBy": "2027-06-22" }
]
```

ACA "subscriber/FSL-internal" maps to registry state
`approved_commercial` (subscriber). Sign-off is not counsel review
(`counselReviewed: false`). SENTINEL catalogue gate now allows
independent-mode services for AltoRank/Sellbird; upstream AGPL adapter
modes (`agpl_service`, `commercial_api`) remain disabled, as do
outbound/publication/spend. Status: AltoRank, Sellbird, ACA platform
**signed**; permissive upstreams recorded. Credentials still not
stored. Production NO-GO, revenue USD 0.
