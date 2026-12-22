# Contract gaps — reply formats TRIAPP still has to pin (BT-16)

Generated from `expo/lib/tri/schemas.ts` against TRIAPP 8856a58 2026-12-22. The route manifest and openapi.json prove that a route exists and how it is gated; every success body there is "handler-defined". Where the app's shape below is loose, the screen shows the server's fields generically (names and values as sent) instead of a designed card, and nothing was tightened by guessing.

What TRIAPP needs to supply for each row: a named response schema for the route in packages/contracts, exported in openapi.json.

| Route | App call | Screens | Loose part | Shape name in the app |
|---|---|---|---|---|
| `GET /v1/apex/decisions` | decisions | /personal, /review | open record, unknown value | Decisions |
| `POST /v1/controls/emergency` | emergencyWorkspace | /emergency | open record, unknown value | EmergencyControl |
| `GET /v1/agents/readiness` | agentReadiness | /agents | unknown value | AgentReadiness |
| `GET /v1/teams` | teams | none yet | open record | Teams |
| `GET /v1/nexus/heartbeats` | heartbeats | /home, /missions | open record, unknown value | Heartbeats |
| `GET /v1/hermes/sessions` | hermesSessions | /missions | open record, unknown value | HermesSessions |
| `GET /v1/agent-manager/providers/health` | providersHealth | /optimizer | open record | ProvidersHealth |
| `GET /v1/memory/conflicts` | memoryConflicts | /memory | open record, unknown value | MemoryConflicts |
| `POST /v1/memory/explain` | memoryExplain | /memory | open record, unknown value | MemoryExplain |
| `POST /v1/memory/correct` | memoryCorrect | none yet | open record, unknown value | AutoBuild |
| `POST /v1/memory/forget` | memoryForget | /memory | open record, unknown value | AutoBuild |
| `GET /v1/intelligence/goals` | goals | /personal, /review | open record, unknown value | Goals |
| `GET /v1/wealth/ideas` | ideas | /personal, /studio | open record, unknown value | Ideas |
| `POST /v1/search/global` | search | /search | unknown value | SearchResults |
| `GET /v1/ventures/status` | venturesStatus | /ventures | open record, unknown value | VenturesStatus |
| `GET /v1/ventures/pilots` | venturesPilots | /ventures | open record | VenturesPilots |
| `GET /v1/revenue/offers` | offers | /revenue | open record, unknown value | Offers |
| `GET /v1/revenue/opportunities` | opportunities | /revenue | open record, unknown value | Opportunities |
| `GET /v1/revenue/kdp/projects` | kdpProjects | /products, /studio | open record, unknown value | KdpProjects |
| `GET /v1/revenue/products` | products | /products | open record, unknown value | Products |
| `GET /v1/quant/orders` | quantOrders | /quant | open record, unknown value | QuantOrders |
| `GET /v1/quant/experiments` | quantExperiments | /quant | open record, unknown value | QuantExperiments |
| `POST /v1/quant/emergency/:action` | quantEmergency | /emergency | open record, unknown value | QuantEmergency |
| `GET /v1/acquisition/prospects` | prospects | /growth | open record, unknown value | Prospects |
| `GET /v1/youtube/plans` | youtubePlans | /studio, /youtube | open record, unknown value | YoutubePlans |
| `POST /v1/skill-factory/auto-build` | teachSkill | /skills | open record, unknown value | AutoBuild |
| `POST /v1/wealth/ideas` | captureIdea | /studio | open record, unknown value | IdeaCreated |
| `POST /v1/skill-factory/emergency/pause` | skillsEmergencyPause | /emergency | open record, unknown value | AutoBuild |

28 loose shapes across 75 calls.

## Shapes pinned from the TRIAPP code in this run

Read from the handlers and their TypeScript types, not from the manifest:

- `GET /v1/revenue/businesses/detail` → `{ business: BusinessEntity }` (revenue-engine/business-registry.ts)
- `GET /v1/revenue/finance/report` → `{ report: PortfolioReport }` (revenue-engine/portfolio-finance.ts)
- `GET /v1/ventures/status` → inline object in http/routes.ts; `registryCounts` kept as open records per area
- `GET /v1/ventures/pilots` → `{ pilots: VenturePilotResult[], honesty }` (ventures/pilots.ts)
- Error body → `PublicErrorEnvelope` with the 21 codes of `ErrorCodeSchema` (packages/contracts/src/index.ts)

## Other gaps found

- **Idempotency (BT-14).** 13 routes are flagged as referencing an idempotency key. The only flagged route the app calls is `POST /v1/jarvis/command`, and its request body (`JarvisCommandBodySchema`) has no key field: the server generates one internally. The app therefore has no key to send anywhere yet, keeps single-send plus read-back, and the offline draft queue stays blocked. Needed: an `idempotencyKey` field (or header) on the command route and on approvals and emergency controls.
- **Missions (BT-02).** `POST /v1/missions` and `POST /v1/missions/complete` exist; no route lists or opens a mission. The mission screens stay on labelled sample data in demo mode and show Not available when connected.
- **Studio (BT-03, BT-04).** No list route for cinema jobs, campaigns, scenes or inspections. `GET /v1/assets` exists and is the first candidate once its reply is pinned.
- **Pause state (BT-07).** Only `POST /v1/controls/emergency`; no route reports which pauses are in force.

## Update of 2026-12-22 (second run)

Read from the TRIAPP code at 8856a58 and pinned in `expo/lib/tri/schemas.ts`:

- `GET /v1/revenue/kdp/packages` → `KdpPackages`, from `PublishingPackageManifest` in `apps/api/src/modules/revenue-engine/kdp.ts`. `mode` is always `manual_required`.
- `GET /v1/ghl/capabilities` → `GhlCapabilities`, from `GhlCapabilityEntry` in `apps/api/src/modules/integrations/ghl-sync-registry.ts`; `notes` is always present.

Confirmed still missing on the server (no route in the manifest, checked in `apps/api/src/http/routes.ts`):

- **Payment state per order (BT-12).** `POST /v1/commerce/orders` and `POST /v1/commerce/orders/verify-payment` exist; no route reads an order. Only `GET /v1/commerce/pnl` (verified profit and loss) can be shown.
- **GoHighLevel read-back (BT-11).** `POST /v1/ghl/sync` writes and verifies; no route lists sync records.
- **Pause state (BT-07).** `POST /v1/controls/emergency` only. The handler writes `emergency_control.halted` / `emergency_control.resumed` to the audit log, so the app shows the newest of those from `GET /v1/audit-logs` as "last recorded", never as a live reading.
- **Missions and Studio (BT-02, BT-03, BT-04).** Unchanged: `POST /v1/missions`, `POST /v1/missions/complete` and the cinema routes are write-only.
- **Repeat-safe sending (BT-14).** `JarvisCommandBodySchema` is strict and has no key field; the server makes its own key for the advisory path. The app therefore never resends: unsent and lost-answer messages are held on the phone (`expo/lib/tri/outbox.ts`) until the owner sends them.
- **Alerts with the app closed (BT-08).** `POST /v1/devices/push-token` answers `pushSending: "uncommissioned_no_firebase_config"`. The server's quiet hours are fixed at 20:00 to 06:00 in `proactive-evaluator.ts`; the phone's default matches.
- `POST /v1/proactive/evaluate` is not called by the app: it needs the admin role and records an alert from whatever event the caller claims, which a phone must not do on its own.

## Update of 2026-12-22 (TRIAPP merge, manifest 329 routes)
- `GET /v1/missions` -> `MissionList`, `GET /v1/missions/detail` -> `MissionDetail`: pinned verbatim from `MissionContractSchema` in packages/contracts (BT-02 list/detail bound; steps/agent/cost/inspection still absent).
- `GET /v1/controls/emergency` -> `EmergencyState { controls, halted }`: pinned from the handler (BT-07 workspace/global read-back bound; absent row = halted:false, null fields).
- Contract list regenerated from the 329-route manifest by scripts/gen-mobile-contract.py; the 28 loose shapes above remain BT-16.

## Update 2026-12-22 frontend-completion (BT-16 closed in sandbox)
All 28 loose shapes above are now pinned from handlers/module types in `apps/mobile-expo/lib/tri/schemas.ts` and mirrored server-side in `packages/contracts/src/phone-responses.ts`; demo fixtures rewritten to exact shapes. Three genuinely open nested values remain typed records: Hermes `modelConfig`, Ventures pilot `evidence` keys, Quant experiment `params` keys. Manifest regenerated to 373 routes after reconcile onto main ab311e9; mobile contract list regenerated.
