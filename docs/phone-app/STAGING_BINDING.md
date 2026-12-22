# Binding the app to a TRIAPP staging server

Nothing in the code changes to connect. The build reads two settings and nothing else (a test enforces this).

## Settings (names only — no values are stored in this repository)

| Name | Value to set | Notes |
|---|---|---|
| `EXPO_PUBLIC_TRI_API_URL` | The staging server's https address | Checked by `validateBaseUrl`: https only, no private or local network address. Unset or invalid → demo mode, automatically. |
| `EXPO_PUBLIC_TRI_ENV` | `sandbox` | Anything other than `production` is treated as sandbox and labelled on screen. Do not set `production` during the build. |

These ship inside the app, so they must never hold a key, token or password.

## Signing in

The test owner signs in on the app's sign-in screen with the staging account's email and password. The password goes only to the address above (`POST /v1/auth/login`), is never stored, and the session lasts 15 minutes with renewal. Use an account that exists only on staging.

## Web preview (Quick view)

The TRIAPP server allows browser origins only from `TRINITY_CORS_ALLOWED_ORIGINS` and stays closed otherwise. To use Quick view against staging, the staging server must list the preview's exact origin there. An installed phone build is not a browser and does not need this.

## Re-run checklist against staging

Record each line as Pass, Fail or Blocked (with what blocks it) in `ACCEPTANCE.md`. Blocked is never Pass. Quick view is not a phone test.

| Test | What to do on staging | Still blocked by |
|---|---|---|
| T-01 | Wrong password, right password, let the session lapse, sign out | — |
| T-02 | Switch workspace; ask for a workspace the account cannot see | — |
| T-03 | Speak a command, review it, send it | Physical phone |
| T-04 | Give APEX a mission | BT-02, BT-06 |
| T-05 | Approve and reject a pending request; let one expire | — |
| T-06 | Pause and resume | BT-07 for read-back |
| T-07 | Turn the network off mid-read and mid-action | BT-14 for the offline queue |
| T-08 | Studio | BT-03, BT-04 |
| T-09 | KDP projects | BT-10 |
| T-10 | Payments | BT-12 |
| T-11 | GoHighLevel, YouTube | BT-09, BT-11 |
| T-12 | Notifications | BT-08, physical phone |
| T-13 | Finance, business detail and report | — |
| T-14 | Models and agents | — |
| T-15 | Samsung S24/S25 | NC-02 |
| T-16 | Screens at 360, 390, 412 wide; large text; screen reader | Physical phone |
| T-17 | Inspect traffic: one host only, no token elsewhere | — |
| T-18 | Build id, test counts, blocked list | Owner go |

Also compare each reply against `schemas.ts`: a "The server answered in an unexpected format" message names the route whose shape needs correcting.
