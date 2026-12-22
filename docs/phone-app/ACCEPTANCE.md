# TRI phone app — acceptance run T-01 to T-18

Run: 2026-12-22, on top of commit `d07ab5f`, sandbox build in demo mode (no `EXPO_PUBLIC_TRI_API_URL`).

## What this run can and cannot prove

- No TRIAPP staging server, test owner account or contract pack was available, and no build was installed on a phone.
- "Phone side" means: the app's real client code run against a stand-in server written in
  `expo/lib/tri/acceptance.test.ts`, plus the app opened in Quick view (a browser rendering, not Android).
- A phone-side pass shows the app behaves correctly when the server answers that way. It is not evidence of what the
  real server answers. **No test is recorded as fully passed.** Blocked is never counted as passed.

## Results

| Test | Phone side | End to end | Evidence / what is missing |
|---|---|---|---|
| T-01 Sign-in | Pass | Blocked: staging | Wrong credentials: one request, no token, plain message; ended session signs the owner out; nothing sent without a session; altered or expired stored session not restored; every call goes only to the build's server. Protected storage on Android not checked (NC-02). |
| T-02 Workspace switch, ID tamper | Pass after fix | Blocked: staging | Refusal shown as "no access". **Fixed:** a saved copy stayed on screen after the server refused access; it is now removed from screen and phone. Server-side denial not exercised. |
| T-03 Voice | Pass after fix (Quick view) | Blocked: phone | **Fixed:** spoken words were sent as soon as the phone stopped listening; they now go into the message box for review and nothing is sent until the owner sends. Microphone explained before permission; cancel present. Real recording, playback and stop not checked on a phone. |
| T-04 APEX mission | Not testable | Blocked: BT-02, BT-06 | No confirmed route returns a mission id, status or proof. The app shows "nothing was executed" unless the server says otherwise. |
| T-05 Approvals | Pass after fix | Blocked: staging | **Fixed:** (1) a phone without fingerprint could approve with no identity check; device PIN now counts, and with no screen lock approving is refused. (2) The request is re-read just before sending and refused if action, target, cost, content hash or expiry changed, or it expired or was decided. Sent once; read-back before "confirmed". Server rejection of a tampered request not exercised. |
| T-06 Pause and emergency | Pass after fix | Blocked: BT-07, staging | **Fixed:** the app said "paused"/"resumed" on any accepted answer; it now says so only when the answer states the state, otherwise "accepted, cannot yet read back". Sent once. "No further paid or outbound dispatch" is a server property, not checked. |
| T-07 Offline and retry | Pass after fix | Blocked: BT-14, staging | Reads retried once under the same request id; changes never re-sent; unknown outcome said plainly; saved copies marked out of date. **Fixed:** a fast double tap could send an action twice. Offline draft queue not built (needs idempotency keys). |
| T-08 Studio creative | Partial (sample data) | Blocked: BT-03, BT-04 | Screens built after this run. Tests: a version can be approved only when an inspection of that exact file passed with no critical defect; no inspection means no score; a damaged file says so. Real signed files and real inspections not available. |
| T-09 KDP | Not testable | Blocked: BT-10 | Project list only; no package files, listing or royalty shown. |
| T-10 Payments | Not testable | Blocked: BT-12 | No payment proof route bound; demo money is zero and labelled synthetic. |
| T-11 GoHighLevel and YouTube | Not testable | Blocked: BT-09, BT-11 | Plans and capabilities only; uploads and results shown as "Not available". |
| T-12 Notifications | Not testable | Blocked: BT-08 | No opt-in flow or push registration exists. **Fixed:** the screen claimed the server does not send pushes; it now states only what this app cannot do, with the ticket. |
| T-13 Financial | Partial | Blocked: staging | Missing figures read UNKNOWN, never zero (tests); demo figures labelled synthetic. Source time and currency from the real server not verified. |
| T-14 Models and agents | Partial | Blocked: staging | Providers shown as configured or not; no credentials in the app (T-17 scan). Real status and routing evidence not verified. |
| T-15 Device (Samsung) | Not run | Blocked: NC-02 | Needs an installed build on a physical phone. |
| T-16 Visual and accessibility | Pass after fix (Quick view) | Blocked: phone | 27 screens at 360, 390 and 412 wide: no sideways overflow, no off-screen text, no console errors, every control named. **Fixed:** a 35 px-wide "Open" button, a cut-off "UNKNOWN" figure, English screen-reader labels in APEX. Screen reader, font scaling, back button and contrast on a phone not checked. |
| T-17 Security | Pass (app code) | Blocked: staging | Scan tests: no keys or credentials in the app, only the server address and environment are read from the build, screens never call the network, only the session goes into protected storage, backup off, test package id. Tenant leakage and unauthorised writes are server properties, not checked. |
| T-18 Release | Partial | Blocked: owner go | Source at the commit above; 49 tests, typecheck and lint pass; blocked list in `BACKEND_TICKETS.md`. No installable build was produced, so there is no build id. No production GO is asserted. |

## Unverified assumptions

- Paths: every call now exists in the TRIAPP route manifest at 8856a58 (contract test). Reply shapes: only the four routes added on 2026-12-22 and the error envelope were read from the TRIAPP code; the other shapes still come from the earlier build (see CONTRACT_GAPS.md).
- The pause read-back looks for a `halted` value in the server's answer; if the server names it differently the app reports "cannot yet read back" rather than a false confirmation.

## Run of 2026-12-22 — contract reconciliation (no staging server)

Phone-side only. Nothing below was run against a live server or on a phone.

- **Verified by tests (74 pass, 0 fail, 0 skipped; typecheck both configs and lint clean):** every app call exists in the TRIAPP manifest and no read is a server-side mutation; the error envelope is read exactly (code, public message, reference), a non-envelope error shows nothing from its body, a network failure reads as no connection, a 401 ends the session once; new calls for business detail, finance report, Ventures status and pilots have demo answers that match shapes read from the TRIAPP code.
- **Seen in Quick view (demo mode):** business detail from Revenue, the Ventures screen, the server map, and the mission summary button (the demo answers that APEX is not connected; no real summary was produced).
- **Blocked, unchanged:** T-04 (BT-02, BT-06), T-08 (BT-03, BT-04), T-09 (BT-10), T-10 (BT-12), T-11 (BT-09, BT-11), T-12 (BT-08), T-15 (NC-02), and every end-to-end column (no staging address or test account).
- **Not done in this run:** notification opt-in flow, deep links behind unlock, quiet hours, tablet and landscape layouts, large-text and screen-reader pass; KDP packages, commerce orders and GHL read-back are not bound because their replies have not been pinned.

## Run of 2026-12-22 — phone quality and APEX watch (no staging server)

Phone-side only. Nothing below was run against a live server or on a phone.

- **Verified by tests (93 pass, 0 fail, 0 skipped; typecheck both configs and lint clean):** quiet hours (alerts off by default, only urgent breaks through, default window equals the server's 20:00 to 06:00); links into the app (only real screens, held while locked, released once after unlock, unknown links dropped); held messages (kept when offline, marked uncertain when the answer is lost, never kept after a server answer); pause read-back from the audit log; what APEX raises and in which order; every pressable control has a role, every text field a spoken name, no text locked to one size; the app turns with the phone and runs full size on a tablet.
- **Seen in Quick view (demo mode):** the APEX watch panel on Home and Alerts and a tap from it to Approvals; quiet-hours steppers; print packages; the GoHighLevel list; last recorded pause state; Home at 390x844, 820x1180 and 844x390.
- **Not seen anywhere yet:** the phone's permission prompt, an alert actually appearing, an alert or link opening a screen after unlock, text at the largest system size, a screen reader reading the screens. These need a phone (NC-02).
- **Blocked, unchanged:** T-04 (BT-02, BT-06), T-08 (BT-03, BT-04), T-10 (BT-12), T-11 (BT-09, BT-11), T-15 (NC-02), and every end-to-end column. T-09 moves to "shown, not downloadable" (BT-10). T-12: opt-in, quiet hours and opaque text are built; delivery with the app closed stays blocked (BT-08).

## Update 2026-12-22 frontend-completion layer
Sandbox-verified only: server phone slice tests, mobile schema/demo parity, idempotency replay/no-double-send logic, signed upload/download tokens. T-01..T-18 end-to-end remain Blocked on staging URL + test owner account; T-15/NC-02 Samsung physical still Blocked; push delivery, YouTube OAuth, personal connectors, object-storage byte delivery still Blocked. Blocked is never Pass.
