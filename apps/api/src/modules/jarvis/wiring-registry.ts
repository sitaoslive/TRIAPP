/**
 * Wiring registry — TRIAPP ↔ Muse (Trinity) ↔ Jarvis, honest states.
 * Applied 2026-12-23 from the full wiring map patch Dani approved.
 * A link is live_verified only with named live evidence; sandbox proof
 * never upgrades itself. Verified revenue stays USD 0 until settled.
 */
export type WiringState =
  | "live_verified" | "sandbox_verified" | "partial" | "blocked" | "missing";

export interface WiringLink {
  id: string; from: string; to: string; state: WiringState;
  score: number; evidence: string; next: string; ownerGate: boolean;
}

export const WIRING_LINKS: WiringLink[] = [
  { id: "muse-github-triapp", from: "Muse", to: "TRIAPP repo",
    state: "live_verified", score: 95,
    evidence: "PR merge only CI green on exact head, repeated through PR #89",
    next: "keep pattern", ownerGate: false },
  { id: "muse-render-staging", from: "Muse", to: "Render staging",
    state: "partial", score: 85,
    evidence: "/health/ready DB up verified; Free tier spins down idle",
    next: "keep-warm watch; 24/7 host commissioning", ownerGate: false },
  { id: "jarvis-pwa-api", from: "Jarvis PWA", to: "TRIAPP API",
    state: "sandbox_verified", score: 80,
    evidence: "/jarvis/ 200 staging, cookie session 8h, Show-me/voice/push intake",
    next: "Dani Samsung install + sign-in proof (NC-02)", ownerGate: true },
  { id: "muse-ghl", from: "Muse", to: "GoHighLevel",
    state: "live_verified", score: 85,
    evidence: "store live $13/$19/$29 delivery proven, MAP live, posts scheduled",
    next: "qualified traffic, first verified sale", ownerGate: false },
  { id: "ghl-automation", from: "GHL", to: "Automation workflows",
    state: "blocked", score: 30,
    evidence: "agency ticket TKT-048853 submitted, no enable yet",
    next: "agency enable, then MAP DM + auto-grant test-proven", ownerGate: false },
  { id: "muse-jarvis-bridge", from: "Muse", to: "Jarvis live bridge",
    state: "partial", score: 55,
    evidence: "governed queue/poll/write-back on durable DB store (jarvis_bridge_messages), sandbox-verified; operator poll not yet live-run",
    next: "Muse cron polls queue with owner session (live run)",
    ownerGate: true },
  { id: "push-voice", from: "TRIAPP", to: "Push/Voice",
    state: "partial", score: 45,
    evidence: "voice in/out browser APIs + VAPID-gated push subscribe/intake; sender uncommissioned",
    next: "owner VAPID keys, then sender + encrypted endpoint store",
    ownerGate: true },
  { id: "money-loop", from: "Traffic", to: "Verified profit",
    state: "partial", score: 60,
    evidence: "store delivery proven in test, orders 0, verified revenue USD 0",
    next: "first verified sale, then reconcile and scale on evidence",
    ownerGate: true },
];

export function wiringStatus() {
  const score = Math.round(
    WIRING_LINKS.reduce((a, l) => a + l.score, 0) / WIRING_LINKS.length);
  return {
    score,
    production: "NO-GO" as const,
    verifiedRevenueUsd: 0,
    links: WIRING_LINKS,
    blockers: WIRING_LINKS
      .filter((l) => l.state === "blocked" || l.state === "missing")
      .map((l) => l.id),
    ownerGates: WIRING_LINKS.filter((l) => l.ownerGate).map((l) => l.id),
  };
}
