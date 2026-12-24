---
name: governed-automation-lanes
description: "Turn a blanket do-everything-automatically or approve-everything request into named lanes, accounts, caps and gates, then run inside them without step-by-step asking."
---

# Governed Automation Lanes

## Translate blanket approval into lanes

- Answer a request to do everything automatically, approve everything, or stop asking for clicks with the concrete lanes it can cover. Never answer that request with a generic refusal or a generic promise.

- Name each lane by its outcome, the exact account or workspace it touches or its local scope when no account is involved, the actions allowed inside it, and its spending cap or explicit zero spend. Treat a lane missing any of those as unapproved until the user settles them.

- Separate work into three groups in the reply. Work that runs click-free now, work the user can allow once per site or account, and work that stays owner-approved each time such as identity, bank, two factor, spending beyond the cap, live payments, publishing an unseen batch, outbound messages to real people, deletions, and a production go decision.

- Ask for one decision only, such as approving the named lanes and caps or approving the exact batch prepared inside them. Do the preparation first so the decision is the only thing left.

- Record an approved lane with its account, cap, and stop condition in the goal or tracked item that owns the work, or in memory when neither exists. A later continue extends work inside an approved lane and does not create a new lane, raise a cap, or approve a new account.

## Verify the account lane before touching anything

- Check which account, workspace, subaccount, project, and role a service is actually signed in as before configuring, deploying, importing, or sending the user to sign in. Several similar accounts are the normal failure mode, and the wrong one looks identical until the expected resource is missing.

- Read the signed-in identity and the visible resource list back from the service itself. Stop before any change when the expected service, project, or location is not in that account, and report the account found and what it actually holds.

- Check the role before promising a setting. A subaccount user cannot grant agency-level permissions, a workspace member cannot always change billing or members, and an app installation cannot grant a permission the app never requests. When the role cannot do it, route around it with an owned layer or a drafted request instead of sending the user hunting for a toggle.

- Use the sign-in method and account the user named for that service, and pass that exact account into every browser task for the service. Do not retry a rejected saved password or a wrong-account sign-in unchanged.

- Keep test and live resources apart by name and verify the mode on screen before a test order, import, or deploy. Never link a live secrets group, live payment key, or production service into a staging lane to make a check pass.

## Diagnose sign-in and credential failures before retrying

- Separate the failure causes before asking the user to try again. Wrong account, browser autofill filling a different password, a truncated or malformed pasted value, a revoked credential and a credential saved in the wrong place all look like a plain rejection and each needs a different fix.

- Verify your own placement and readback first when a saved credential fails its identity test, before blaming the user's entry.

- Stop asking the user to re-enter the same credential after the second failed attempt with no new information. Park that lane safely, name what is proven and what is not, and offer a different route instead of another identical entry.

- Change one variable per retry and say which one changed, such as typed manually with autofill declined, a fresh credential after revoking the old one, or a different account profile. A retry that changes nothing teaches nothing and burns the user's patience.

## Run inside the lanes

- Connect, configure, repair, and test inside an approved lane without asking step by step. Batch the report instead of batching the questions.

- Prove each lane with a harmless read or a test-mode round trip before claiming control. A connected account, an open tab, a saved login, and a configured adapter are four different states, and none of them alone proves the lane works.

- Keep unconsented prospects, scraped lists, and other unapproved inputs out of customer systems. Score and file them as market intelligence, and import only records with the consent the destination requires. Never accept a consent attestation the evidence does not support to finish an import.

- Stop a lane at its cap, gate, or failed check and keep the other lanes moving. Report the stopped lane with the exact evidence and the one owner action that unblocks it.

## Guide unavoidable owner steps

- Remove the owner step first when a connector, an API, a test-mode check, or a prepared exact batch can do the work. Hand over a manual chore only when the step is truly owner-only.

- Guide one step at a time when the user is stuck or asks for it. Give the exact screen, the exact field or button, and what done looks like, then wait for their confirmation before the next step.

- Offer a no-tool fallback when a step assumes something the user may not have, such as a password generator, a paid plan slot, or a second project. Check plan limits and free slots before instructing the user to create another resource.

- Never ask the user to paste a secret value, code, or password into chat. Confirm only that it is stored, then verify by the resulting state.

## Report what automation actually did

- Lead with what ran, what was verified, and what it cost against the cap. Separate verified live, verified in test mode, partial, and blocked states.

- Check the last run result before calling a scheduled job or watch live. A job that exists and is enabled can still be failing or finishing unfinished, and listing it as running automation hides exactly the gap the user asked you to close.

- Name every approval prompt the user will still see and why it exists, so an allow click is expected rather than a surprise. Reduce prompts by batching exact items for one approval instead of asking item by item.

- End with the single next decision or owner step that unblocks the most, with the work behind it already prepared.

## Available connectors

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.

- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.

## Alternatives for better results

- Reuse an owned automation layer you control when a platform permission belongs to someone else, and keep the permission request as a parallel track rather than a blocker.

## Reference files

- [Dated enhancement notes](~/workspace/custom-skills/governed_automation_lanes/references/dated-enhancements.md) holds dated autonomy synthesis and project design parameters appended 2026-12-23. Open it with `muse.read` only when that dated detail matters. The method above stands without it.

## Routing and quality contract (2026-12-24)

- **Route here when:** the request matches governed-automation-lanes — key signals: governed, automation, lanes, turn, blanket, do-everything-automatically, approve-everything, request, named, accounts.
- **Do not route here when:** a more specific skill owns the outcome, the request is outside this skill's stated scope, or required inputs/authorization are missing; escalate or hand off instead of improvising.
- **Execution order:** confirm objective, inputs, business lane and authorization → apply: Translate blanket approval into lanes; Verify the account lane before touching anything; Diagnose sign-in and credential failures before retrying; Run inside the lanes → produce the deliverable → verify against the acceptance checks below before claiming completion.
- **Acceptance checks:** output directly addresses the stated objective; facts, prices, claims and identifiers are sourced or explicitly marked unverified; no invented proof, testimonials, revenue or capability; format fits the requested channel; failures and blockers are reported as verified / partial / blocked.
- **Trinity gates override:** exact-batch approval before publishing, consent + suppression before outbound, USD 5/day prepaid cap, story-first and independent quality scoring for creative, EN social unless a Spanish lane is specified, and owner-only identity/bank/Stripe-live/production-GO decisions. Personal, LEX and Atomé data never enter Trinity business workflows.
- **Evidence:** record inputs used, deliverable location, checks run and result; a skill file existing is not proof of competence or commercial outcome.
