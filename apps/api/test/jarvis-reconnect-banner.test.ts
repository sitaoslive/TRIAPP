import { describe, expect, it } from "vitest";
import { JARVIS_PWA_HTML, JARVIS_PWA_VERSION } from "../src/http/jarvis-pwa.js";

describe("Jarvis reconnect banner: no false-down on transient blips", () => {
  it("stays silent on first retry, banners only on repeated failure", () => {
    expect(JARVIS_PWA_VERSION).toBe("7.1.1");
    expect(JARVIS_PWA_HTML).toContain("reconnectBannerShown");
    expect(JARVIS_PWA_HTML).toContain("Stay silent on the first retry");
    expect(JARVIS_PWA_HTML).toContain("if (i >= 1)");
  });

  it("any success clears a shown reconnect banner (parallel loads)", () => {
    expect(JARVIS_PWA_HTML).toContain(
      'if (reconnectBannerShown) { reconnectBannerShown = false; banner("Reconnected.", "ok"); }',
    );
  });

  it("final failure resets banner state so the exact error surfaces", () => {
    expect(JARVIS_PWA_HTML).toContain("reconnectBannerShown = false;\n  throw lastErr");
  });
});
