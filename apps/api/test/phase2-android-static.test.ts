import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * C-015 PHASE2 static verification. This proves source/manifest/gradle
 * wiring only — it is NOT compilation and NOT device verification.
 * Compilation: CI job `android-integrity` (assembleDebug + testDebugUnitTest)
 * or local JDK17+SDK35 (see docs/ANDROID_CI_PROPOSAL.md).
 * Device: owner Samsung acceptance remains BLOCKED (scenario S24).
 */
const android = join(process.cwd(), "apps/android");
const read = (rel: string) => readFileSync(join(android, rel), "utf8");
const kt = (rel: string) => read(`app/src/main/java/studio/trinityai/tri/${rel}`);

describe("C-015 Android static wiring (not compile/device proof)", () => {
  it("manifest registers widget receiver + FCM service + permissions, backup off", () => {
    const manifest = read("app/src/main/AndroidManifest.xml");
    expect(manifest).toContain(".widget.TriWidgetProvider");
    expect(manifest).toContain("android.appwidget.action.APPWIDGET_UPDATE");
    expect(manifest).toContain(".push.TriFirebaseMessagingService");
    expect(manifest).toContain("com.google.firebase.MESSAGING_EVENT");
    expect(manifest).toContain("android.permission.POST_NOTIFICATIONS");
    expect(manifest).toContain("android.permission.USE_BIOMETRIC");
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
  });

  it("gradle declares WorkManager, Biometric and FCM; no google-services plugin/json committed", () => {
    const gradle = read("app/build.gradle.kts");
    expect(gradle).toContain("androidx.work:work-runtime-ktx");
    expect(gradle).toContain("androidx.biometric:biometric");
    expect(gradle).toContain("com.google.firebase:firebase-messaging");
    expect(gradle).not.toContain("com.google.gms.google-services");
    expect(existsSync(join(android, "app/google-services.json"))).toBe(false);
  });

  it("WorkManager sync is persistent, encrypted, network-constrained, fail-closed", () => {
    const sync = kt("worker/TriWorkManagerSync.kt");
    expect(sync).toContain("class TriSyncWorker");
    expect(sync).toContain("EncryptedQueueStore");
    expect(sync).toContain("AndroidKeyStore");
    expect(sync).toContain("NetworkType.CONNECTED");
    expect(sync).toContain("enqueueUniqueWork");
    expect(sync).toContain("Result.failure()"); // no session -> fail-closed
    const queue = kt("worker/TriSyncWorker.kt");
    expect(queue).toContain("MAX_ATTEMPTS");
    expect(queue).toContain("droppedPermanent");
    expect(kt("network/TriApiClient.kt")).toContain("Idempotency-Key");
  });

  it("biometric gate uses BiometricPrompt and MainActivity is FragmentActivity", () => {
    const gate = kt("security/BiometricGate.kt");
    expect(gate).toContain("BiometricPrompt");
    expect(gate).toContain("FAIL_CLOSED_UNAVAILABLE");
    const main = kt("MainActivity.kt");
    expect(main).toContain("FragmentActivity");
    expect(main).toContain("BiometricPolicy.decide");
    expect(main).toContain("TriWidgetAction.fromExtra");
  });

  it("FCM fails closed without google-services and never displays payload text", () => {
    const push = kt("push/TriFirebaseMessagingService.kt");
    expect(push).toContain("UNAVAILABLE_NO_GOOGLE_SERVICES");
    expect(push).toContain("FirebaseApp.getApps");
    expect(push).toContain("TriPushPolicy.sanitize");
    expect(push).not.toContain("message.notification?.body");
    expect(push).not.toContain("message.data[\"body\"]");
  });

  it("widget exposes three auth-required actions and no sensitive banner", () => {
    const provider = kt("widget/TriWidgetProvider.kt");
    for (const id of ["widget_action_briefing", "widget_action_approvals", "widget_action_pause"]) {
      expect(provider).toContain(id);
      expect(read("app/src/main/res/layout/widget_tri.xml")).toContain(id);
    }
    expect(kt("widget/TriQuickActionWidget.kt")).toContain("requiresAuth");
  });

  it("no hardcoded secrets in Android sources", () => {
    const files = [
      "MainActivity.kt",
      "network/TriApiClient.kt",
      "worker/TriSyncWorker.kt",
      "worker/TriWorkManagerSync.kt",
      "security/BiometricGate.kt",
      "security/SecureSessionStore.kt",
      "push/TriFirebaseMessagingService.kt",
      "widget/TriWidgetProvider.kt",
    ];
    for (const f of files) {
      const src = kt(f);
      expect(src, f).not.toMatch(/sk_(live|test)_|whsec_|AIza[0-9A-Za-z_-]{10,}|-----BEGIN/);
    }
  });
});
