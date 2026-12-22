# Proposed contracts — Studio and missions (BT-02, BT-03, BT-04)

Status: **proposal, not confirmed**. No TRIAPP route is known to return these records. The phone screens are built
against the shapes in `expo/lib/tri/studio/model.ts`; nothing here is in `api.ts` or the action map. In a connected
build the screens show "Not available" with the ticket; only demo mode has content, and it is synthetic.

When the real contract arrives: add the routes to `api.ts`, `schemas.ts`, `actionMap.ts` and the demo answers, then
change `expo/lib/tri/studio/useStudio.ts` to read from them. Change `model.ts` wherever the real replies differ.

## What the screens need

| Screen | Needs from the server | Ticket |
|---|---|---|
| Studio project list | id, name, business or product, kind, stage, updated time, cover image link | BT-03 |
| Project | brief (goal, audience, message); concepts with title, direction, palette, image link, chosen flag | BT-03 |
| File review | per file: versions with number, note, content hash, created time, private signed link, owner decision | BT-03 |
| Quality evidence | per version: inspector, what was inspected, hash of the inspected file, time, verdict, criteria with score and maximum, critical defects | BT-04 |
| Approve a version / ask for changes | a route bound to the version's content hash, guarded by owner approval | BT-03 |
| Mission list and detail | id, title, status, agent, start and finish time, steps with status, cost so far, artifact hash, inspection result, blocked reason, linked approval id | BT-02 |

## Rules the app already enforces on these records

- A version can be approved only when an inspection exists, was made on that exact file (hashes equal), passed, and lists no critical defect.
- A score is shown only as the inspection's own total; with no inspection or inconsistent numbers, no score is shown.
- A completed mission counts as verified only with an artifact hash and a passed independent inspection; otherwise it reads "finished, not independently checked".
- The new-project brief is sent today as words to APEX through the existing command route. No project is reported as created until the server lists one.

## Mapping onto routes TRIAPP really has (checked at 8856a58)

No `/v1/studio` route exists. Nearest real routes, and what is missing before a screen can use them:

| Screen need | Candidate route | Exists | Missing |
|---|---|---|---|
| List creative projects | none (`POST /v1/projects` creates only) | create only | A list route and its reply |
| Files of a project, versions | `GET /v1/assets` | yes, read-only | Pinned reply; version and content hash per file; private signed download link |
| Start production from an approved brief | `POST /v1/cinema/jobs` | yes, approval-gated, takes `idempotencyKey` | Not wired: the phone must not start paid jobs before job read-back exists |
| Quality evidence per version | `POST /v1/cinema/inspect-quality` | yes, on request | A stored, listable evaluation bound to the file hash (BT-04) |
| Concept board | `/v1/cinema/campaigns`, `/scenes`, `/timelines` | create only | List routes |
| Mission list and detail | `POST /v1/missions`, `POST /v1/missions/complete` | create and complete only | List and detail routes (BT-02) |

The approval rule does not change: a version can be approved only when an inspection of that exact file hash passed with no critical defect.
