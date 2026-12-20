# Android CI / Release Proposal (C-015, PHASE2 batch 5)

> Proposal only — `.github/workflows/ci.yml` was **not** edited in this batch
> (the GitHub App lacks `workflows` permission; PR #14 already carries a CI
> change that needs owner handling). Apply via a normal PR with workflow
> permission.

## Current state (verified in repo)

- CI already has job `android-integrity`: JDK 17 + Gradle,
  `gradle :app:assembleDebug :app:testDebugUnitTest --no-daemon`
  (working directory `apps/android`). This compiles the C-015 code
  (WorkManager, BiometricPrompt, FCM service, widget) and runs
  `TriRemediationTest` + `TriPhase2Test`.
- No Gradle wrapper is committed (`gradlew` absent); CI relies on
  `gradle/actions/setup-gradle`. Local builds need a system Gradle 8.9+
  (AGP 8.7.3), JDK 17, Android SDK platform 35 + build-tools.
- No `google-services.json`, no signing config, no Play distribution.
  FCM is fail-closed (`UNAVAILABLE_NO_GOOGLE_SERVICES`) until the owner
  supplies Firebase config. Push token server registry exists (C-015 phase-3: `POST/GET/DELETE /v1/devices/push-token`, hash-only storage, `registered_hash_only`); sending remains uncommissioned without Firebase config + encrypted token store.
- Local compile attempt (PHASE2 batch 5): Temurin JDK 17 + Android SDK
  platform 35/build-tools 35.0.0 + Gradle 8.11.1 were installed into the
  workspace toolchain (`hidden_files/toolchain`, outside the repo), but the
  Gradle daemon cannot communicate in this sandbox — even a trivial
  one-task build fails with "Could not receive a message from the daemon"
  (daemon log stops after startup; `--foreground` hangs). So local
  `assembleDebug`/`testDebugUnitTest` are **BLOCKED_SANDBOX_DAEMON**, not
  failed code. CI `android-integrity` remains the compile gate; first CI run
  on this code is the real compile evidence.
- Physical-device certification (owner Samsung) has **not** happened;
  emulator/CI success must never be reported as device verification.

## Proposed CI additions (in priority order)

1. **Commit the Gradle wrapper** (`gradle wrapper --gradle-version 8.11.1`)
   and switch CI to `./gradlew` for reproducible local/CI parity.
2. **Lint gate:** `:app:lintDebug` with the report uploaded as an artifact;
   fail on errors, warn on warnings.
3. **Release build check (unsigned):** `:app:assembleRelease` in CI to catch
   R8/resource-shrink breakage early. No signing keys in CI until the owner
   provides a keystore via secrets; never commit a keystore.
4. **Instrumented smoke (optional, nightly):** emulator job running only
   launch + widget-provider + biometric-unavailable paths. Label results
   `emulator`, never `device`.
5. **Dependency pinning:** version catalog (`libs.versions.toml`) for
   work-runtime / biometric / firebase-messaging; Dependabot `gradle`
   ecosystem entry.

Example job delta (illustrative, not applied):

```yaml
  android-integrity:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: "17" }
      - uses: gradle/actions/setup-gradle@v4
      - working-directory: apps/android
        run: gradle :app:assembleDebug :app:testDebugUnitTest :app:lintDebug --no-daemon
      - uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: android-lint-report
          path: apps/android/app/build/reports/lint-results-debug.html
```

## Owner actions to close C-015 fully

1. Firebase project → `google-services.json` into `apps/android/app/`
   (decide commit vs CI secret) + apply google-services Gradle plugin.
2. ~~Server endpoint to register/rotate FCM device tokens~~ Done phase-3
   (hash-only). Remaining: encrypted-at-rest token store + FCM sender.
3. Server-side `Idempotency-Key` dedupe for `POST /v1/jarvis/command`
   (client already sends the header; body schema is strict).
4. ~~Login UI wiring persisting session meta~~ Done phase-3 (`TriLoginForm`
   -> Keystore session + `tri_session_meta` + FCM registration + refresh/
   logout). Device verification still owner-gated.
5. Signed release build + install on the owner Samsung; acceptance:
   widget visible/actions work, queued command survives reboot and applies
   once, biometric unlock/lock, push received. Record evidence with date,
   device model, APK versionCode/SHA.
