"use client";

import { useCallback, useEffect, useState } from "react";
import { probeBackendHealth, type LiveBackendProbe } from "../lib/api-client";

type Destination = "HOME" | "APEX" | "WORKSPACES" | "STUDIO" | "CONTROL";

const DESTINATIONS: readonly Destination[] = [
  "HOME",
  "APEX",
  "WORKSPACES",
  "STUDIO",
  "CONTROL",
];

const API_BASE_URL = process.env.NEXT_PUBLIC_TRIAPP_API_URL ?? "http://127.0.0.1:3001";

export function OwnerConsole() {
  const [active, setActive] = useState<Destination>("HOME");
  const [probe, setProbe] = useState<LiveBackendProbe>({
    live: null,
    ready: null,
    error: null,
  });
  const [loading, setLoading] = useState(false);

  const refreshHealth = useCallback(async () => {
    setLoading(true);
    const result = await probeBackendHealth(API_BASE_URL);
    setProbe(result);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand-mark">
          <span className="brand-dot" aria-hidden="true" />
          <h1>TRINITY REBIRTH</h1>
          <span className="editorial-accent">APEX OMNI</span>
        </div>
        <div className="workspace-pill" role="status">
          Context: Owner Session Required (Fail-Closed)
        </div>
      </header>

      <nav className="nav" aria-label="Primary destinations">
        {DESTINATIONS.map((dest) => (
          <button
            key={dest}
            type="button"
            className="nav-btn"
            aria-current={active === dest ? "page" : undefined}
            onClick={() => setActive(dest)}
          >
            {dest}
          </button>
        ))}
      </nav>

      <section className="panel" aria-live="polite">
        <h2>{active}</h2>
        {active === "HOME" && (
          <>
            <p className="muted">
              Executive Briefing &amp; Live System Integrity. Zero fabricated metrics: financial and
              mission panels remain locked until an authenticated owner session and verified database
              are connected.
            </p>
            <div className="status-row">
              <div className="status-chip">
                API Liveness: {probe.live ? probe.live.status : "unreachable"}
              </div>
              <div className="status-chip">
                Database Readiness:{" "}
                {probe.ready ? `${probe.ready.status} (${probe.ready.checks.database.status})` : "unreachable"}
              </div>
            </div>
            {probe.error && <p className="muted">Live probe detail: {probe.error}</p>}
            <button
              type="button"
              className="action-btn"
              onClick={() => void refreshHealth()}
              disabled={loading}
            >
              {loading ? "Verifying..." : "Verify Backend Health"}
            </button>
          </>
        )}

        {active === "APEX" && (
          <p className="muted">
            APEX OMNI executive interface (Spanish default, English supported). Requires owner bearer
            authentication and an authorized Model Gateway provider before executing missions.
          </p>
        )}

        {active === "WORKSPACES" && (
          <p className="muted">
            Isolated Workspaces (Personal HQ, Trinity Studio, Trinity Factory, Trinity To Start,
            Trinity Action Lab, Telegram Academy, PETWISE, Atomé Design). Sign in to query
            <code> /v1/workspaces</code>. LEX Supreme Colombia remains strictly isolated.
          </p>
        )}

        {active === "STUDIO" && (
          <p className="muted">
            Creative Factory &amp; SENTINEL Inspection. External media providers (LTX, fal.ai,
            ElevenLabs) remain disabled until authorized and verified against the USD $5/day prepaid
            Financial Governor.
          </p>
        )}

        {active === "CONTROL" && (
          <p className="muted">
            Financial Governor (USD $5/day prepaid ceiling, no automatic top-ups), NEXUS worker
            heartbeats, Hermes quiet hours (20:00–06:00 America/New_York), and Owner Emergency
            Controls (<code>/v1/controls/emergency</code>).
          </p>
        )}
      </section>
    </main>
  );
}
