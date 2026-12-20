# Qwen4-35B-A3B via OmniRoute — operations

Status: **implemented (code + sandbox tests), not integrated, not live verified.**
Qwen4 is registered but `not_configured` / disabled. No weights were downloaded,
no GPU provisioned, no paid inference called. Quant remains paper-only, live
trading disabled. Coordinator wires env-manifest + routes; this partition owns
only `qwen4.ts`, `model-routing.ts`, this doc, and its test file.

## Model identity (no substitution)

- Exact model: `Qwen/Qwen4-35B-A3B`; optional variant `Qwen/Qwen4-35B-A3B-FP8`.
- Qwen Cloud serves it as `qwen4-35b-a3b` — a **paid** API, not assumed free,
  and not a substitute identity for the open-weight model.
- Any other model labelled "Qwen4" is rejected in code
  (`assertExactQwen4ModelId`).

## Revision / license verification (2026-12-20)

Checked against the official Hugging Face model card
(https://huggingface.co/Qwen/Qwen4-35B-A3B, crawled 2026-12-20):

| Fact | Status |
| --- | --- |
| Model exists; post-trained weights + config, Transformers format | verified (primary card) |
| 35B total / 3B activated + 20B n-gram embedding + 2B MTP | verified (primary card) |
| Vision encoder; text/image/video in, text out | verified (primary card) |
| Native context 1,048,576 tokens | verified (primary card) |
| Compatible: Transformers, vLLM, SGLang, TokenSpeed; llama.cpp, Ollama, Unsloth, mlx-vlm, LiteRT-LM | verified (primary card) |
| `reasoning_effort` xhigh / high (default) / low / off + `preserve_thinking` via `chat_template_kwargs` | verified (primary card) |
| Streaming example (`stream=True`, OpenAI-compatible Chat Completions) | verified (primary card example) |
| MTP module updated 2026-12-07, main weights unchanged | verified (primary card) |
| License Apache-2.0 (© 2026 Alibaba Cloud), commercial use allowed | verified (secondary reports reading the repo LICENSE; card text crawl did not expose the license field) |
| Stored checkpoint ≈56.8B params, BF16 ≈113.65 GB, 33 safetensors shards; FP8 ≈60.2 GB | verified (secondary, from HF API/safetensors headers) |
| Current revision commit SHA | **UNVERIFIED** — not obtainable from the crawled card text. Operator must record and pin it (`QWEN4_REVISION`, 40-char SHA) before enablement. |
| Structured-output / tool-calling support on any specific OmniRoute endpoint | **UNVERIFIED** — capability test required per endpoint |
| Rate limits | **UNVERIFIED** |

## Free-inference availability report

**No verified free hosted inference for `Qwen/Qwen4-35B-A3B` was confirmed
from primary sources on 2026-12-20.** Community Hugging Face Spaces claim HF
Inference Providers routing (e.g. deepinfra, featherless-ai, primeintellect);
that is unverified, may be metered against the caller's HF account, and is
**not** assumed free. Qwen Cloud `qwen4-35b-a3b` is paid (secondary reports
≈$0.06/M input, $0.36/M output tokens — treat as unverified pricing).

Consequence: cost class is `unknown` (unknown price ≠ 0), free quota is
unverified, and the integration stays ready for an **authorized** endpoint
with status `not_configured`. Routing rejects Qwen4 until an operator
verifies a genuinely free quota (or explicitly authorizes paid use with a
budget) **and** real capability tests pass on the pinned revision.

## Provider capability matrix

| Capability | Model (card) | OmniRoute endpoint | Gate |
| --- | --- | --- | --- |
| Streaming | supported (example) | unverified | capability test `streaming` |
| Structured output | unverified | unverified | capability test `structured_output` |
| Tool calling | unverified (built-in tools claimed on Qwen Cloud only) | unverified | capability test `tool_calling` |
| Reasoning effort control | supported | unverified | capability test `reasoning_control` |
| Vision / video understanding | supported | unverified | capability test `vision` |
| Image generation | **not supported** (text out) | n/a | never claim |
| Prompt-injection resistance | unverified | unverified | capability test `prompt_injection` |

Lifecycle: `registered → capability_testing → available/degraded/unavailable/disabled`.
"Connected" may only be claimed after a real (non-mocked) capability test
passes on the pinned revision; this is enforced in code.

## Hardware / hosting requirements (estimates)

Size from **stored** parameters (incl. 20B n-gram table + 2B MTP ≈ 56.8B),
never from the 3B activated count:

- BF16 weights: ≈105.8 GiB (113.65 GB reported) — estimate.
- FP8 weights: ≈52.9 GiB by parameter math (≈60.2 GB reported for the
  official FP8 checkpoint, which likely keeps some tensors at higher
  precision) — estimate.
- Plus KV cache (grows with the 1M-token context actually used), activations,
  vision encoder runtime and framework overhead — runtime-dependent,
  **UNVERIFIED** here.
- Practical implication: server-class / multi-GPU or large unified-memory
  hosting for BF16; FP8 still needs a large-memory accelerator. Community
  4-bit GGUF builds exist (secondary reports) but are third-party artifacts
  requiring separate provenance review. **No GPU provisioning is authorized
  by this integration.**

## OmniRoute routing configuration

Qwen4 plugs into the **existing** OmniRoute gateway
(`OmniRouteHttpAdapter`, `CanonicalModelGateway`,
`OMNIROUTE_VERIFIED_MODELS_JSON`) — no competing gateway. The policy layer
(`model-routing.ts`) enforces free-first ordering:

verified free quota > self-hosted > included/subscription > NeoKens
(only if explicitly authorized) — paid fallback rejected by default.

- Unknown price is never treated as 0 and is not routable.
- Quota/budget exhaustion ⇒ queue / fall back to a verified free route /
  notify owner. Never silent spend.
- Qwen4 is preferred for suitable complex reasoning and long context within
  budget, deprioritized for trivial tasks.
- Adaptive reasoning budgets (off/low/high/xhigh) with provider-compatibility
  downgrade; bounded context/output/timeout; raw reasoning traces are never
  persisted in routing records.
- Multi-model pipeline: HERMES evidence → Qwen4 analysis → coding model →
  deterministic engine → SENTINEL → APEX → NEXUS, bounded steps; LLM
  agreement is not correctness.
- Business availability (Quant, Press, Digital, Automate, Creative Studio,
  Social Planner, TRI Chat): all `not_configured` for Qwen4 today; vision
  understanding ≠ image generation.

To make Qwen4 routable, an operator must: (1) pin `QWEN4_REVISION`,
(2) configure an authorized endpoint, (3) verify free quota or obtain paid
authorization + budget, (4) run the six real capability tests, and only then
(5) add the descriptor produced by `toOmniRouteVerifiedDescriptor` to the
OmniRoute verified catalog. Until then it returns `null` and unrelated
models keep working.

## NeoKens fallback policy

NeoKens is consumed **only** when explicitly authorized by the owner
(`neokensExplicitlyAuthorized`), within `AI_DAILY_BUDGET_USD`. Defaults:
`AI_PAID_FALLBACK_ENABLED=false`, `AI_DAILY_BUDGET_USD=0`. The usage ledger
rejects unauthorized paid/NeoKens entries and queues/notifies on budget
exhaustion instead of spending silently.

## trust_remote_code / tokenizer risk and pinning procedure

The reference Qwen4 tokenizer/processor requires `trust_remote_code=True`
and depends on `tiktoken` (primary card). That is arbitrary code execution
from the model repo: it must be reviewed and pinned before enablement, run
isolated (no secrets, no broker credentials, no network beyond need), and
never enabled implicitly. The included Jinja compat template
(`tokenizer-compat/`) produces the same formatted text but **different token
IDs** — do not mix tokenizers between training/serving paths.

Pinning procedure:

1. Record the exact repo commit SHA from the HF API/repo page; set
   `QWEN4_REVISION` to it. Never track a moving branch name.
2. Review the tokenizer code at that revision (diff vs. previous pin on
   every update); record reviewer + date.
3. Verify file inventory/sizes and hashes at that revision before any
   download (downloads are not authorized by this integration).
4. Re-run all six capability tests after any revision change; a new
   revision resets lifecycle to `capability_testing`.

## Environment variables (placeholders only)

| Key | Default | Secret | Meaning |
| --- | --- | --- | --- |
| `QWEN4_ENABLED` | `false` | no | Master switch |
| `QWEN4_MODEL_ID` | `Qwen/Qwen4-35B-A3B` | no | Exact id; other values rejected |
| `QWEN4_REVISION` | _(empty)_ | no | Pinned 40-char commit SHA, required before enablement |
| `QWEN4_ENDPOINT_URL` | _(empty)_ | no | Authorized OmniRoute endpoint; empty = `not_configured` |
| `QWEN4_FREE_ONLY` | `true` | no | Reject paid Qwen4 routes while true |
| `QWEN4_MAX_CONTEXT_TOKENS` | `262144` | no | Bounded context actually requested (≤ 1,048,576) |
| `QWEN4_MAX_OUTPUT_TOKENS` | `8192` | no | Bounded output per call |
| `QWEN4_TIMEOUT_MS` | `120000` | no | Per-call timeout bound |
| `AI_FREE_FIRST` | `true` | no | Free-first routing across Trinity |
| `AI_PAID_FALLBACK_ENABLED` | `false` | no | Paid fallback off by default |
| `AI_DAILY_BUDGET_USD` | `0` | no | No paid inference authorized at 0 |
| `HF_TOKEN` | _(empty)_ | **yes** | Secret-store only; never in frontend, logs, prompts or repo |

Secrets never appear in frontend code, logs, prompts, routing records or
model context; broker credentials are rejected from routing context in code
(`validateRoutingContext`).

## Benchmarks

Harness fixtures exist for Trinity workloads (quant interpretation,
extraction, JSON, tools, long-context, code, math, business, marketing,
publishing, multilingual, vision, prompt-injection). They are **unrun**
(score `null`); mocked runs are classified `mocked_not_scored`. No scores
are fabricated, and vendor benchmark claims are not adopted as Trinity
evidence.
