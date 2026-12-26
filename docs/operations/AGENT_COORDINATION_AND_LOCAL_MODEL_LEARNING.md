# TRIAPP agent coordination and local model learning — 2026-12-26

Baseline: main `6785ca95a8c37e314f766475812d4aaf27043c81`.
Scope: source-level reconciliation and sandbox validation, not live inference,
deployment, training, or provider commissioning. No new scheduler, model
gateway, agent registry, or database schema.

| Requirement | Canonical implementation | Reconciliation |
| --- | --- | --- |
| Executive decisions and mission authorization | APEX, goal-and-autonomy-engine, durable-agent-fabric.ts | Existing owner-authorized bounded DAG. Automatic proposal generation and owner review still need end-to-end commissioning. |
| Durable execution and dependencies | nexus-orchestrator.ts, worker-runtime.ts, mission_agent_steps, mission_agent_dependencies | Existing leases, fencing, failure propagation and recovery. Reuse; no second queue. |
| Shared handoff evidence | missions/agent-artifact-evidence.ts, mission-engine.ts, durable-agent-fabric.ts | Exact SHA-256 of draft/run/evidence, independently persisted provenance, same mission/plan/actor, completed trace and closed Hermes session checked before downstream inference. Manual inspection text is insufficient. |
| Independent quality | mission-engine.ts, quality_inspections, audit_logs | Internal deterministic evaluator records provenance atomically with inspection. This proves integrity only, not factual accuracy, creative quality, market success or revenue. Legacy in-progress graph steps without this proof need fresh authorized execution. |
| Model access | providers/model-gateway.ts, http-adapters.ts, model-routing.ts | Existing free-first gateway. Reject coerced/contradictory cost declarations and provider mismatches. Plan steps may select a bounded owner-authorized model tier (routine/standard/reasoning); tier is immutable with the plan and still zero-cost. Keep Qwen exact-model policy, budget gates and no silent paid fallback. |
| Persistent learning | learning/learning-engine.ts, Company Brain, memory-service.ts | Existing trusted outbox observations and champion/challenger guards; no implicit training labels, private trace export or model promotion. |
| Real weight adaptation | external isolated training environment; Ollama serving via existing OmniRoute | Not commissioned. See plan below. |
| Owner reporting | TRI/JARVIS and existing agent plan API | Existing status API; deeper cross-agent progress, semantic QA and owner approval UI remain. |

## How to train local models without creating another provider gateway

Ollama serves/imports models; a customized Modelfile is not gradient training.
Use the existing OmniRoute OpenAI-compatible gateway as the single serving
path, not as a trainer. For weight adaptation, train an adapter offline
using Hugging Face Transformers + PEFT (LoRA or QLoRA for compatible models).
Merge as supported by the base model and export compatible Safetensors or
GGUF; import with Ollama's documented Modelfile and create command.
Check architecture compatibility before training, especially MoE and vision.

Candidate evaluation, not a verified live catalog or model ranking:

- Gemma 4 family: compare available small local variants for routine agents
  and larger variants for multimodal understanding if memory permits.
- Ministral 3 8B: first lightweight tool/vision specialist candidate.
- gpt-oss 20B: compare for structured, reasoning and developer tasks when
  hardware permits. Evaluate larger versions only with appropriate resources.
- DeepSeek-R1 distill variants: compare for planning, not automatic tool trust.
- Exact Qwen4 per existing QWEN4_OMNIROUTE.md policy; no silent substitution
  with another Qwen ID or unverified adapter. Hardware and license must be verified.

Open weights and local serving can eliminate per-request provider fees, not
electricity, storage, compute, hardware, or paid cloud fallback. Model quality,
license, revision, context, tool reliability and zero metering must be tested.

### Commissioning sequence

1. Inventory actual CPU, RAM, GPU/VRAM, disk and intended concurrency. Pick
   a compatible model and pinned version; verify license/commercial usage.
2. Start with controlled retrieval from workspace-scoped Company Brain and
   approved skill/prompt updates. Keep raw reasoning, credentials, PII,
   confidential business data and other workspace material out of training.
3. Build a private versioned dataset from explicitly approved examples and
   validated corrections. Track data provenance, consent, license and dataset
   hash. Separate train/validation/test by mission and time; never label a
   deterministic SENTINEL integrity pass as correctness or revenue.
4. Compare an untouched baseline on frozen held-out tasks (valid JSON, tool
   scopes, injection resistance, non-fabrication, accuracy, latency, memory,
   cost and business isolation). Use LoRA/QLoRA only on a supported architecture
   in an isolated, explicitly authorized hardware environment; no cloud spend.
5. Export and import the trained candidate privately. Example after an approved
   compatible model was exported:
   ```text
   FROM ./approved-model.gguf
   ```
   ```sh
   ollama create trinity-specialist-v1 -f Modelfile
   ollama run trinity-specialist-v1
   ```
   No model is downloaded or trained by this change.
6. Connect Ollama to the installed OmniRoute version's OpenAI-compatible
   provider on a private network, using the reachable local API root ending
   in /v1. Do not expose an unauthenticated local model server on the public
   internet. Disable cloud/paid fallbacks for this route; check actual
   provider-side routing and usage, not label alone.
7. Register only the exact discovered model alias in the existing operator
   catalog, `OMNIROUTE_VERIFIED_MODELS_JSON`, after real independent capability
   and cost tests. Use numeric zero only for verified no-per-request-charge
   routing, `billingCategory: "local"`, and accurate capability flags.
   Existing model gateway catalog verification intersects discovery, but
   model availability by itself is not quality or free-quota verification.
8. Run held-out champion/challenger evaluation and require independently
   measured safety and quality evidence, an owner-approved candidate change
   and rollback to the unchanged version. Never auto-promote from subjective
   scores, task completion or a model-generated success claim.

Official references (checked 2026-12-26):
- https://docs.ollama.com/import
- https://docs.ollama.com/modelfile
- https://docs.ollama.com/api/openai-compatibility
- https://huggingface.co/docs/transformers/quantization/finetune
- https://huggingface.co/docs/peft/main/package_reference/lora
- https://ollama.com/library/gemma4
- https://ollama.com/library/ministral-3
- https://ollama.com/library/gpt-oss
- https://ollama.com/library/deepseek-r1
- The installed OmniRoute distribution/version is not verified here. Its
  provider setup must be checked against its actual version and documentation.

## Tests

- durable-agent-fabric.test.ts: real sandbox graph execution, tampered
  recomputed draft + manually minted lookalike inspection, revoked evidence,
  no downstream model call; approved per-step model tier selects the expected
  zero-cost model and changing the immutable plan is refused.
- free-model-catalog-integrity.test.ts: unknown/null/false/string price,
  contradictions, provider identity and actual free local descriptor.
- Exact-head GitHub CI required. Production and physical-device acceptance
  remain distinct gates.
- Final local gates: 176 Vitest files / 1,762 passing tests, 3 existing
  environment-dependent skips; build, strict typecheck, guards, secret scan,
  docs truth and architecture audit passed. Zero circular dependencies,
  duplicate routes or architecture fitness violations. Exact-head CI required.
