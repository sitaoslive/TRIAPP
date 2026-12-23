# TRI daily Samsung UX — 2026-12-23

Owner directive: super user-friendly, easy to manage, simple language.
Navigation clear (Today / Money / Approvals / Talk to Muse), one next
action, no jargon, buttons work or show the exact error, session renews.

## Shipped in code (sandbox-verified, production NO-GO)

1. **Bottom menu Samsung-safe**: four big targets (Today, Money,
   Approvals, Talk to Muse), 64dp minimum, padded by the system
   navigation-bar inset so Samsung gesture/button bar never covers it.
   No horizontal scrolling. Businesses / Safety / Trading (paper) live
   under "More" on Today.
2. **Session 8 hours + auto-refresh**: owner login/refresh TTL
   900s → 28800s (`OWNER_SESSION_TTL_SECONDS`). App refreshes
   automatically 2 minutes before expiry and again before any action
   if expiry is near. Refresh failure shows the exact server error.
3. **Plain language**: Today shows one next step ("Check approvals
   waiting for you") plus honest Verified / Partial / Blocked rows,
   each tappable. Login is email + password only (no API URL, no
   workspace ID). Every rejection shows HTTP status + server code +
   message; network failures show exception type + message. Nothing
   fails silently.
4. **Version bump**: Android 0.2.0, versionCode 2.

## APK rebuild — BLOCKED locally, exact reason

JDK 17 + Android SDK 35 + Gradle 8.9 were downloaded and installed in
the sandbox, but the Gradle daemon cannot receive messages from its
client in this environment (daemon starts, client connection fails;
loopback itself works). No APK was produced from this layer; the
installed v0.1.0 APK does not contain these changes yet.

Paths to the APK, in order:
1. Owner applies the Android CI workflow (workflow files cannot be
   pushed by the Muse GitHub App) → CI builds `assembleDebug` with
   `-PTRI_API_BASE_URL=https://trinity-api-staging.onrender.com` and
   uploads the APK artifact.
2. Any machine with JDK 17 + Android SDK 35:
   `gradle :app:testDebugUnitTest :app:assembleDebug -PTRI_API_BASE_URL=https://trinity-api-staging.onrender.com`

## Install guide (when APK exists)

1. Download `TRI-app-v0.2.0-staging.apk` on the Samsung.
2. Tap the file → allow install from this source if asked → Install
   (upgrades v0.1.0 in place; same signing key required for upgrade,
   otherwise uninstall first — sign-in will be needed again).
3. Open TRI → email + password → Sign in.
4. Check: bottom menu fully visible above Samsung nav, Today shows
   one next step, session says "Signed in until HH:mm — refreshes
   automatically."
5. Report the exact screen/error back. Physical-device acceptance
   (NC-02) is only certified by that report.

Verified revenue USD 0, live-verified 0%, production NO-GO.
