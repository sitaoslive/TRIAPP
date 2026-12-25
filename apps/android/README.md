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
  Login UI persists the encrypted session + `tri_session_meta` after
  `/v1/auth/login` (`MainActivity.kt`), so biometric unlock has a stored
  session to open; live login remains uncertified (no staging/device proof).
- **FCM:** `TriFirebaseMessagingService` registered; allowlisted types only,
  fixed non-sensitive notification copy (payload text never displayed),
  `POST_NOTIFICATIONS` requested at runtime. **Fail-closed without owner
  Firebase config:** no `google-services.json` is committed and the
  google-services plugin is not applied, so push reports
  `UNAVAILABLE_NO_GOOGLE_SERVICES` and no token registration is faked.
  The server endpoint exists (`POST`/`DELETE /v1/devices/push-token`,
  `push/push-token-service.ts`; client methods in `TriApiClient.kt`);
  actual FCM delivery still requires owner Firebase config + device proof.
- **Tests:** JVM unit tests `TriRemediationTest` + `TriPhase2Test` +
  `TriPhase3Test` (3 JVM test files; 24 tracked Android files total)
  (queue/codec/biometric policy/push policy/widget actions) run via
  `:app:testDebugUnitTest`; static wiring is also asserted in
  `apps/api/test/phase2-android-static.test.ts` (static ≠ compile ≠ device).

## Build & Certification Status (Section 83)

- **Current State:** `implemented` (code-side). There is no Android CI job
  yet (`.github/workflows/ci.yml` is TypeScript + Python only; workflow files
  are owner-applied). Verified locally 2026-12-25 (PR #129): `assembleDebug`
  + `lintDebug` (0 errors) + `testDebugUnitTest` green with AGP 9.5.3
  (built-in Kotlin; `org.jetbrains.kotlin.android` plugin removed), Kotlin
  Compose plugin 2.5.0, Compose BOM 2026.12.00, firebase-messaging 26.0.3.
  See `docs/ANDROID_CI_PROPOSAL.md` for the proposed CI job and the owner
  actions needed to close C-015 fully.
- **Host Requirement:** JDK 17+ (verified Temurin 21) + Android SDK platform
  37.2 (`compileSdk 37`, minor 2; `targetSdk` still 35) + Gradle 9.9.4.
  Wrapper text files are committed, but `gradle-wrapper.jar` (binary) could
  not transit the GitHub connector and `gradlew` may lack its executable bit:
  owner must add the jar (`gradle wrapper --gradle-version 9.9.4`) before
  `./gradlew` works from a fresh clone.
- **Physical Device Certification:** Required before any mobile release per
  Section 83; emulator or source compilation is never reported as
  physical-device verification. Owner Samsung acceptance remains BLOCKED
  (phase2 scenario S24).

## Partition D: REVENUE + QUANT destinations

- `TriDestination.REVENUE` / `TriDestination.QUANT` added with screens in
  `TriScreens.kt`, dispatch in `MainActivity.kt` (Revenue → `GET
  /v1/revenue/overview`, Quant → `GET /v1/quant/status`, owner session
  required, raw bodies never rendered), and typed client methods in
  `TriApiClient.kt` (revenue overview/businesses/KDP projects/marketplaces,
  quant status/strategies/bots, owner emergency pause/kill/resume,
  revenue-quant command). Server enforces paper mode, live disabled,
  USD 0 verified revenue, and approval gates — the app fabricates nothing.
- **Compile status: VERIFIED 2026-12-25** — `assembleDebug`, `lintDebug`
  (0 errors, 29 warnings) and `testDebugUnitTest` (16 tests) pass locally on
  the PR #129 head (see above). Physical Samsung acceptance remains BLOCKED
  (not emulator, not static checks).

## Android acceptance (2026-12-22)

The independent Android workflow runs debug APK compilation, JVM tests, lint and
API 35 emulator instrumentation. Install the debug APK artifact only after
build success; this is not production signed. The emulator checks locked launch
and stable navigation; it does not certify live credentials, voice recognition,
biometrics, Firebase, payments or a physical Samsung.

Build with Gradle 9.9.4, JDK 17+, compileSdk 37.2 (targetSdk 35). The API origin is build-time
`-PTRI_API_BASE_URL=https://your-authorized-api.example.com` (default
`https://trinityai.studio`); do not supply credentials in the URL. Owner
workspaces are discovered from the authenticated backend. Voice recognition
uses the Android speech activity and requires a separate send action.
Automatic offline mutation replay is disabled until server-side idempotency is
durable. No live writes or financial actions are part of CI.
