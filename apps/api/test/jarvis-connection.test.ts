import { describe, expect, it } from "vitest";
import { heartbeat, updateCheck, sanitizeTelemetry, remoteConfig,
  healthDashboard, autoFixGate } from "../src/modules/jarvis/connection.js";

describe("tri direct connection + self-update + telemetry", () => {
  it("heartbeat honest: no live bridge, no phone control, push blocked", () => {
    const h = heartbeat();
    expect(h.bridge.liveClaudeBridge).toBe(false);
    expect(h.phoneControl).toBe(false);
    expect(h.pushRinging.refs).toEqual(["BT-08", "BT-21"]);
    expect(h.productionGo).toBe(false);
  });
  it("update: checksum fail-closed, never silent install", () => {
    expect(updateCheck(1).updateAvailable).toBe(false);
    expect(updateCheck(1, { versionCode: 2, versionName: "0.2.0",
      sha256: "bad", changelog: "x" }).updateAvailable).toBe(false);
    const ok = updateCheck(1, { versionCode: 2, versionName: "0.2.0",
      sha256: "a".repeat(64), changelog: "x" });
    expect(ok.updateAvailable).toBe(true);
    expect(ok.silentInstall).toBe(false);
    expect(ok.userConsentRequired).toBe(true);
  });
  it("telemetry: consent required, secrets/personal dropped", () => {
    expect(sanitizeTelemetry({ error: "boom" }, false).accepted).toBe(false);
    const out = sanitizeTelemetry({ error: "boom", token: "x", email: "y" }, true);
    expect(out.accepted).toBe(true);
    expect(out.dropped).toContain("token");
    expect(out.dropped).toContain("email");
  });
  it("remote config fail-closed; overrides rejected", () => {
    const cfg = remoteConfig({ paid_execution: true });
    expect(cfg.every((f) => !f.enabled && f.failClosed)).toBe(true);
  });
  it("health honest; autofix safe automatic, risky approval", () => {
    expect(healthDashboard({ api: true }).healthy).toBe(false);
    expect(autoFixGate("restart_staging_service").mode).toBe("automatic_safe");
    expect(autoFixGate("deploy_production").mode)
      .toBe("exact_owner_approval_required");
  });
});
