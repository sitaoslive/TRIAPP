# Universal Excellence Engine — Gap Matrix (§§1–28)

Base audited: main `e2ece07` (PR #62); reconciled locally onto main
`57bd5be` (PR #63 master-plan gap, 376 routes) -> 386 routes. NEXUS
PR #52/#54 still open at last check, so push is held per queue order. Sandbox only: no deployment, publishing, spending, outbound, live
trading or paid inference. USD 5/day prepaid ceiling, free-first.
AUTONOMY_CHARTER remains DRAFT; publishing stays batch-approval.
Live-verified 0%, verified revenue USD 0, production NO-GO.

Canonical modules reused (no parallel duplicates):
`cinema/creative-qa.ts` (P0-07 rubric + critical-defect taxonomy),
`cinema/brand-tokens.ts` (BrandProfile), `cinema/cinema-service.ts` +
`creative-studio.ts` + `providers.ts` (image/video pipelines, structured
prompt specs), `learning/learning-engine.ts` (champion/challenger
experiments, self-improvement guardrails), NEXUS (leases/execution),
providers/model-gateway + AI Optimizer (routing), revenue-engine portfolio
autonomy (creative inspection), youtube modules.

| § | Capability | State | Where |
|---|---|---|---|
| 1 | Mission / quality-over-cost principles | existing+new | AGENTS.md constitution; this layer encodes gates |
| 2 | Audit before implementation | done | this matrix; inventory in PR body |
| 3 | Prompt Intelligence Registry + 14-layer Compiler | **new** | `modules/excellence/prompt-registry.ts` (versioned, provenance hash, injection quarantine, missing-layer validation) |
| 4 | Prompt library families (5 families, 56 disciplines) | **new seed** | seed records draft status, methodology/decision rules/evidence/failure conditions; approval + measured performance are owner/learning gates |
| 5 | Creative DNA | **new** (embeds canonical BrandProfile) | `creative-intelligence.ts` validate/forbidden-styles; persistence via existing creative store/business records = partial |
| 6 | Reference Intelligence | **new** rights-gated | inspiration vs direct use, unknown rights blocked, no scraping source type |
| 7 | Concept Laboratory | **new** | 9-criteria independent scoring, budget gate, only winner paid |
| 8 | Premium Image Factory | existing pipeline, partial | cinema providers/studio; premium artifacts uncertified, provider uncommissioned (owner gate) |
| 9 | Cinematic Video Factory | existing pipeline, partial | cinema service scenes/timelines/inspect-quality; flagship video uncertified |
| 10 | Post-production studio | existing+recipe | deterministic FFmpeg/typography recipes selected first; render execution in cinema pipeline |
| 11 | Digital product excellence | existing, partial | revenue-engine KDP/products; usefulness evaluation hooks via council rubrics |
| 12 | Website/app excellence | existing, partial | frontend layers merged; visual regression/accessibility gates partial |
| 13 | AI agent/service excellence | existing, partial | agent-fabric/manager, Hermes; adversarial eval scenarios partial |
| 14 | Expert Critic Council 12 roles + SENTINEL | **new** | `critic-council.ts` deterministic aggregation, SENTINEL veto, self-approval refused |
| 15 | Quality gates <85/85–91/92–95/96–100 + critical override | **new** (reuses P0-07 defects) | `classifyQuality`; uncalibrated labelled, never certification |
| 16 | Autonomous Correction Engine | **new planner** | defect→root cause→smallest fix→reinspect, retry/budget caps, identical-retry refusal; fix execution in cinema pipeline |
| 17 | Model recipes | **new** | `production.ts` free-first, deterministic-first, uncommissioned fail-closed |
| 18 | Continuous learning champion/challenger | existing + hooks | registry emits exact refs for `ContinuousLearningEngine.createExperiment`; promotion evidence-gated, never auto-applied |
| 19 | Commercial performance learning | existing, partial | learning engine + revenue lifecycle; asset-lineage fields in §22 contract |
| 20 | Provisioning | **new checklist planner** | inherits certified infrastructure, reuse vs provision |
| 21 | APEX Creative Command Center | **new intent planner** | deterministic utterance→workflow plan, SENTINEL always, batch-approval publishing; voice execution existing TRI/Hermes partial |
| 22 | Production data contract | **new validator** | IDs/version/cost/score/license/attribution, tenant isolation; durable persistence partial (existing tables) |
| 23 | Parallel production | **new planner** | priority/quota/concurrency/reservations/dedup/dependencies/cancel; execution leases in NEXUS |
| 24 | Production certification | **new** | 13 checks incl. calibration; sandbox level only |
| 25 | Benchmark suite | **new synthetic** | 10 tasks, labelled synthetic_sandbox, expertReviewed=false; expert calibration = owner gate |
| 26 | Deliverables docs | this folder | GAP_MATRIX + module docs; canonical equivalents consolidated, not 12 duplicate files |
| 27 | Mandatory E2E tests | sandbox subset | `apps/api/test/excellence-engine.test.ts`; live generation/inspection/provider/voice tests blocked-owner (uncommissioned) |
| 28 | Final execution command | partial by design | escalates genuine exceptions; no autonomous publishing/spending |

Counts: new 11 (§§3,4,5,6,7,14,15,16,17,20,21,22,23,24,25 — 15 items),
existing/partial 10 (§§1,8,9,10,11,12,13,18,19,28), done 1 (§2),
consolidated 1 (§26), sandbox-subset 1 (§27). Blocked-owner gates:
provider commissioning (image/video/voice), expert benchmark calibration,
prompt approval, staging credentials, Samsung acceptance, first publishing
lane batch approval, production GO.

Routes added (10): `GET /v1/excellence/registry`, `POST /v1/excellence/compile`,
`POST /v1/excellence/concepts/evaluate`, `POST /v1/excellence/council/evaluate`,
`POST /v1/excellence/quality-gate`, `POST /v1/excellence/correction/plan`,
`POST /v1/excellence/production/plan`, `POST /v1/excellence/certify`,
`GET /v1/excellence/benchmarks`, `POST /v1/excellence/command/plan`.
All authenticated workspace-viewer, deterministic, no side effects.
