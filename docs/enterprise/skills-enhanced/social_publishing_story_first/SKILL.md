---
name: social-publishing-story-first
description: "Story-first social publishing amendment: plan hook, story, characters and format before generating assets, lock plan and cost before credits, challenge and score the exact batch before approval."
---

# Social Publishing Story First

- This amendment corrects the shipped [Social Publishing](/opt/muse/skills/social-publishing/SKILL.md) skill for produced media batches. The base still supplies voice, facts, exact approval, publishing, and verification.

## Plan the story before any asset

- Write the full story for each post before generating anything. Name the hook in the first second, what is shown, who or what is portrayed, the turn, the proof or punchline, and what is being sold or asked for.

- Ground the format in current platform evidence for that account and niche, such as hooks, length, cover treatment, and posting pattern.

- Design the batch as a series with a repeated palette, type treatment, and cover system, so the grid reads as one campaign. Give every post its own idea and metaphor rather than one template with swapped words.

- Generate a unique hero image or clip for each post, made for that exact topic. Treat a repeated image, a repeated crop, or a stock-like filler frame as a critical defect that fails the batch.

## Lock the plan before spending generation credits

- Finish the full plan before generating any paid asset. Story, characters, setting, storyboard, prompts, voice choice and channel fit come first, and generation is the last step rather than the way to explore.

- Study reference profiles as a whole, not one viral post. Extract the technique behind the hook, pacing, camera language, typography, sound design, cover system and call to action, then rebuild that technique in the account's own identity instead of copying layouts, characters or copy.

- Shortlist voices and let the user hear and lock one per character before generating dialogue. Never guess-generate voice takes hoping one lands, and keep the locked voice consistent across the series.

- Estimate the credit or cash cost of the batch and show it before spending. Produce one test asset first, score it against the rubric, and only then release the batch.

- Cap retries per asset. When the same asset fails twice, redesign it on paper instead of generating a third near-identical attempt, and record what the failed attempts cost.

## Produce talking characters and motion

- Script character pieces as dialogue beats between the characters, with who speaks, who reacts, and where the joke or proof lands. A static portrait with captions is an animatic, and label it as one instead of presenting it as a finished reel.

- Generate a start frame and an end frame for each beat, then animate between them with a detailed prompt covering lip movement, gesture, expression change, camera move, and timing. Check that the same character design survives both frames before animating the rest.

- Keep voice, subtitles, sound level, aspect ratio, and cover frame consistent across the batch, and verify each file plays with sound before it enters the approval batch.

- Generate in small verified waves. Confirm the first assets landed and match the story before queueing the rest, instead of firing a large batch that fails or repeats unseen.

## Challenge the batch before approval

- Run a challenge pass over design, format, and content before showing the batch for exact approval. Look for repeated assets, weak first frames, unreadable type, invented claims, off-brand styling, and captions that do not match the media.

- Score only against a written rubric with the defects listed beside the score. A piece with a critical defect does not pass, and redo it instead of explaining the defect away.

- Present the exact batch with each asset visible, its destination account, caption, and language, so approval covers what the user actually saw.

## Respect format stops and language lanes

- Check for a user stop on video or any format before planning assets and produce only approved formats such as stills, carousels and covers until the user lifts the stop.

- Keep social copy in the language lane the user set for that account and treat the wrong language as a critical defect.

- Show the key message on screen as well as in sound when motion is approved, so the piece lands muted.

- Concentrate strong color in the thumbnail and hook when that discipline is set and keep the body natural or monochrome unless the story needs color.

- Judge a hook by stayed to watch, skip rate and qualified replies rather than views alone and record those numbers per post.

## Available connectors

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.

- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.

## Alternatives for better results

- Recut one strong story into several native versions for different platforms, each with its own hero and hook, rather than posting identical copies everywhere.

- Test the first three posts of a new series before producing the full batch, so a format correction costs three assets instead of thirty.

## Reference files

- [Dated enhancement notes](~/workspace/custom-skills/social_publishing_story_first/references/dated-enhancements.md) holds dated hook, retention, algorithm and project design parameters appended 2026-12-23. Open it with `muse.read` only when that dated detail matters. The method above stands without it.

## Routing and quality contract (2026-12-24)

- **Route here when:** the request matches social-publishing-story-first — key signals: social, publishing, story, first, story-first, amendment, plan, hook, characters, format.
- **Do not route here when:** a more specific skill owns the outcome, the request is outside this skill's stated scope, or required inputs/authorization are missing; escalate or hand off instead of improvising.
- **Execution order:** confirm objective, inputs, business lane and authorization → apply: Plan the story before any asset; Lock the plan before spending generation credits; Produce talking characters and motion; Challenge the batch before approval → produce the deliverable → verify against the acceptance checks below before claiming completion.
- **Acceptance checks:** output directly addresses the stated objective; facts, prices, claims and identifiers are sourced or explicitly marked unverified; no invented proof, testimonials, revenue or capability; format fits the requested channel; failures and blockers are reported as verified / partial / blocked.
- **Trinity gates override:** exact-batch approval before publishing, consent + suppression before outbound, USD 5/day prepaid cap, story-first and independent quality scoring for creative, EN social unless a Spanish lane is specified, and owner-only identity/bank/Stripe-live/production-GO decisions. Personal, LEX and Atomé data never enter Trinity business workflows.
- **Evidence:** record inputs used, deliverable location, checks run and result; a skill file existing is not proof of competence or commercial outcome.
