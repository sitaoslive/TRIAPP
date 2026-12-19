# Neokens V2 adaptive optimizer

## Configuration (server only)
Use .env.example for local development; set the same values as secrets/environment variables on the backend host. Never commit .env.

```dotenv
NEOKENS_BASE_URL=https://api.v2.neokens.com/v1
NEOKENS_API_KEY=
NEOKENS_PROTOCOL=openai_compatible
NEOKENS_MODEL_POLICY_JSON=[]
NEOKENS_VERIFIED_BALANCE_CENTS=
NEOKENS_BALANCE_VERIFIED_AT=
TRINITY_PREPAID_ONLY=true
TRINITY_MAX_DAILY_BUDGET_CENTS=500
```

A key allows authenticated catalogue discovery; it does **not** authorize paid inference. Populate reviewed model policies using exact IDs returned by GET /v1/models, a current tariff from your actual pack, evidence and an expiry. Required fields: modelId, family, tier (routine/standard/reasoning), contextWindow, maxOutputTokens, usdMicrosPerMillionTokens (USD 1 = 1000000), maxCostCentsPerCall, supportsTools, supportsStructuredOutput, evidence, validUntil (UTC ISO). No guessed tariffs or fabricated catalogue entries ship. Configure a fresh balance attestation from the actual wallet, not an arbitrary balance (15 minute validity). This is a manual commissioning gate, not an automated wallet integration.

## Owner API
Authenticated owner, workspace-scoped:
* GET /v1/ai-optimizer/neokens/catalogue?workspaceId=… : all discovered IDs, review status, eligible metadata; no inference.
* POST /v1/ai-optimizer/plan : workspaceId, prompt, maxOutputTokens, maxCostCents, optional tier (auto by default) and taskKind (classification, summary, coding, analysis, strategy, general). No inference.
* POST /v1/ai-optimizer/execute : same plus unique idempotencyKey, authorizeExternalProcessing=true, privacyTier=public or internal, optional cacheable=true (public only).

The existing canonical gateway selects by task tier, capability, verified pricing, context length and output budget. Local task rules incur no model-selection tokens. It compares projected fractional cents and reserves the reviewed per-call ceiling; limits output conservatively. Exact cache is scoped by workspace, actor, model policy and prompt; no semantic or confidential caching. Concurrent duplicates coalesce within a process, and durable reservation replay protection prevents a repeated paid dispatch. No retries after ambiguous outcomes; the reservation remains held for reconciliation. No automatic escalation or extra judge calls.

## Commissioning and limitations
The byte-based estimate is a planning heuristic, not a tokenizer or a receipt. Neokens publishes combined-token pack pricing; do not assume provider prompt-cache discounts. Obtain actual charge evidence and verify the adapter's cost header contract before authorizing any paid pilot. If no authenticated actual-cost header is present, the adapter rejects settlement; do not retry or release a potentially consumed reservation. The header is an integration contract pending live verification, not a claimed documented Neokens feature. No automatic top-up. Catalogues, prices, available models and wallet access are not live-verified without credentials. The owner text API is implemented; legacy agent dispatch, multimodal/Codex Responses, automatic wallet reconciliation and UI integration require separate verification/wiring. No production release or paid request was made.
