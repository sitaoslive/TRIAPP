---
name: mobile-office
description: "Verify TRI Android, APEX owner journeys, voice, widgets, notifications and scoped personal office automation."
disable-model-invocation: true
---

# Mobile Office

Read `${CLAUDE_PLUGIN_ROOT}/references/operating-protocol.md` and follow current repository instructions before acting. Use `${CLAUDE_PLUGIN_ROOT}/references/review-catalog.md`, `${CLAUDE_PLUGIN_ROOT}/references/evidence-and-gates.md` and `${CLAUDE_PLUGIN_ROOT}/references/sandbox-scenarios.md` as appropriate. These are supplemental checklists, not proof or new authoritative requirements.

Scope: $ARGUMENTS. Inspect actual Android package/manifest/build variants/signing and API routes; don't assume device acceptance. Private identity/server session plus device biometrics, preference persistence, voice permission, streaming/interrupt/cancel, text fallback, project switching, media/files, actual task status/evidence and approvals. Test loading/error/empty/denial/offline, accessibility/localization, all handlers and backend effects.

Test Android startup/install, process recreation/rotation, network/reconnect, session expiry/logout, background/foreground, cold/warm widget, destinations/multiple instances/rapid taps, isolated PendingIntent, invalid route, authorized fallback/deep link, notification registration/token refresh/logout, priority/quiet hours/dedup/ack, correct test device and no sensitive lockscreen content. Verify exact artifact and signing without secrets; emulator is not physical-device proof. Record target-device acceptance separately.

For office workflows use scoped authorized inbox/calendar/docs/meeting transcript research; verify provenance/timezone/conflicts/availability and project isolation; draft responses/proposals/appointments for required approval, never unapproved sends. Test denied recipients, changed approval, wrong project, duplicate reminder, consent and correct source-linked summaries. Reduce manual steps without weakening controls.
