# TRI Native Android Application (Kotlin + Jetpack Compose)

Implements Directive Sections 57–60:
- Exact Trinity Design System (`#000000`, `#161616`, `#FF6A00`, `#F4F3EF`, `#B3B3B3`).
- Five primary destinations (`HOME`, `APEX`, `WORKSPACES`, `STUDIO`, `CONTROL`).
- Fail-closed `TriSessionState` (zero fake financial dashboards, zero cleartext traffic, `android:allowBackup="false"`).

## C-015 implementation (PHASE2 batch 5, code-side)

- **Widget:** `TriWidgetProvider` registered in manifest; Briefing / Approvals /
  Pause quick actions open `MainActivity` with a fixed extra. No sensitive data
  on the widget; every action requires owner auth inside the app, and Pause
  executes nothing until confirmed after unlock.
- **Offline sync:** WorkManager (`TriSyncWorker`, network constraint,
  exponential backoff, unique work) drains a Keystore AES-256-GCM encrypted
  persistent queue (`EncryptedQueueStore`) that survives process death/reboot.
  Dedupe by idempotency key; key sent as `Idempotency-Key` header (server-side
  dedupe for `/v1/jarvis/command` is still a backend gap). Permanent 4xx drops
  the head command; attempt cap 5 — no poison-pill block. No stored session →
  worker fails closed and the queue is retained.
- **Biometrics:** `BiometricGate` (BiometricPrompt, strong biometric or device
  credential) unlocks a Keystore-encrypted stored session in `MainActivity`
  (`FragmentActivity`). No session / no authenticator → stays locked.
  Note: login UI that persists `tri_session_meta` after `/v1/auth/login` is
  not wired yet, so there may be no stored session to unlock.
- **FCM:** `TriFirebaseMessagingService` registered; allowlisted types only,
  fixed non-sensitive notification copy (payload text never displayed),
  `POST_NOTIFICATIONS` requested at runtime. **Fail-closed without owner
  Firebase config:** no `google-services.json` is committed and the
  google-services plugin is not applied, so push reports
  `UNAVAILABLE_NO_GOOGLE_SERVICES` and no token registration is faked
  (there is also no server endpoint for device tokens yet).
- **Tests:** JVM unit tests `TriRemediationTest` + `TriPhase2Test`
  (queue/codec/biometric policy/push policy/widget actions) run via
  `:app:testDebugUnitTest`; static wiring is also asserted in
  `apps/api/test/phase2-android-static.test.ts` (static ≠ compile ≠ device).

## Build & Certification Status (Section 83)

- **Current State:** `implemented` (code-side). Compilation is gated by CI job
  `android-integrity` (`assembleDebug` + `testDebugUnitTest`); see
  `docs/ANDROID_CI_PROPOSAL.md` for wrapper/lint/release proposals and the
  owner actions needed to close C-015 fully.
- **Host Requirement:** JDK 17 + Android SDK 35 + Gradle 8.9+ (no wrapper committed yet).
- **Physical Device Certification:** Required before any mobile release per
  Section 83; emulator or source compilation is never reported as
  physical-device verification. Owner Samsung acceptance remains BLOCKED
  (phase2 scenario S24).
