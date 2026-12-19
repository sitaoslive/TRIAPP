# TRI Native Android Application (Kotlin + Jetpack Compose)

Implements Directive Sections 57–60:
- Exact Trinity Design System (`#000000`, `#161616`, `#FF6A00`, `#F4F3EF`, `#B3B3B3`).
- Five primary destinations (`HOME`, `APEX`, `WORKSPACES`, `STUDIO`, `CONTROL`).
- Fail-closed `TriSessionState` (zero fake financial dashboards, zero cleartext traffic, `android:allowBackup="false"`).

## Build & Certification Status (Section 83)

- **Current State:** `implemented` (source scaffolded in `apps/android/`).
- **Host Requirement:** JDK 17 + Android SDK 35 + Gradle (not installed on this Windows workstation).
- **Physical Device Certification:** Required before any mobile release per Section 83; emulator or source compilation is never reported as physical-device verification.

## Owner session (audit remediation candidate)

Use the HTTPS URL of your trusted TRI API, your workspace ID, and a short-lived owner access token issued by the existing backend identity system. Do not use a processor or model API key in this field. The app checks the owner role and session expiry against the backend before showing Android's strong-biometric prompt. Enroll a supported biometric on the device first. The token is held in memory rather than saved; leaving the foreground or reaching expiry locks the app. An integrated identity-provider sign-in/refresh flow is still required for general release. The new Android CI job provides a build/lint/unit-test gate; physical Samsung verification remains mandatory.
