# Prompt Engineering System — 2026-12-23 (sandbox-verified, production NO-GO)

Original synthesis. One governed prompt layer for every lane, enhancing the
existing 14-layer compiler + prompt registry
(`apps/api/src/modules/excellence/prompt-registry.ts`) with builders, style
lock, negative constraints, independent red-team scoring and iteration
loops in `prompt-quality.ts`. A prompt passing this gate is verified input
quality, never a verified live result. Live-verified 0%, revenue USD 0.

## Lanes
- **ChatGPT = images.** `buildStoryFirstImagePrompt`: story card mandatory
  (hook/show/portray/sell/turn/proof), Trinity Design V4 style lock verbatim
  (obsidian/ivory, burnt-orange ≤5% hook only, body monochrome, cinematic
  talking character, squint-test hierarchy), keyword law enforced
  (ICON studio / MAP·MAPA lead magnet / PETWISE ROUTINE·RUTINA), English
  social lane, one keyword + one CTA, start/end frame per beat.
- **Claude = advanced coding.** `buildClaudeCodingPacket`: frozen acceptance
  criteria, files in scope, must-not-change, tests named, rollback, output
  contract (patch + evidence + verified/partial/blocked). Secret-pattern
  scan rejects packets containing key/password-shaped values. Subscription
  ≠ API; owner secure sign-in/export/API-cap routes only.
- **Marketing/selling.** `buildMarketingSellingPrompt`: audience pain/desire
  in their words, offer + real proof + market-checked price matching
  checkout (unverified price throws), objections answered honestly,
  consent+suppression, one keyword/CTA, conversion metric + kill/scale.

## Quality gate (all lanes)
Weighted 100-point rubric per domain (`QUALITY_RUBRICS`), weights frozen
before scoring. Pass = **≥92, zero critical defects, independent scorer**
(producer ≠ scorer; self-certification is itself critical). Missing
criteria score zero. Critical examples: repeated hero, copied IP,
unreadable type, wrong language, invented claim/price, secret in packet,
tests not run, non-consented outreach. Redo brief is weakest-first with
the evidence each criterion demands.

## Iteration loop
Max 3 attempts (`planIteration`). One variable per attempt; if score does
not improve, change the story/angle, not just wording. After 3 failures,
escalate to owner with best attempt + redo briefs and one decision — never
loop silently, never inflate scores. Winners become champion prompt
versions via the registry champion/challenger gate (measured evidence,
sample ≥20, owner approval to flip).

## Negative constraints
Per-domain lists (`NEGATIVE_CONSTRAINTS`) ride every compiled prompt:
no copied IP, no repeated heroes, no distorted geometry/watermarks, no
secrets/personal/LEX data, no workflow edits/production/live trading,
no fabricated scarcity/claims, no spam, no publish/send/spend without
exact-batch approval.

## Verification
`apps/api/test/prompt-quality.test.ts` — rubric sums, builders, keyword/
accent/language/price/secret rejections, ≥92 independent scoring,
critical override, iteration accept/redo/escalate.
