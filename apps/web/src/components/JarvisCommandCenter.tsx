// Jarvis command center surface — brand-system tokens (obsidian/ivory,
// eclipse accent, gold only for verified money). Sandbox preview.
const C = { obsidian: "#0A0A0A", graphite: "#2A2A2E", ivory: "#F5EFE3",
  gold: "#C9A24B", eclipse: "#E86A17", smoke: "#CFC6B4", border: "rgba(245,239,227,.16)" }; // DESIGN_V4 tokens, accent <=5%
const cards = [
  ["Verified revenue", "$0", "settled only · test separated"],
  ["Spend today", "$0 / $5", "prepaid cap · organic-first"],
  ["Approvals", "Exact batch", "one-tap · hash · read-back"],
  ["Questions", "Owner-only", "batched daily · never spam"],
];
export function JarvisCommandCenter() {
  return (
    <main style={{ background: C.obsidian, color: C.ivory, minHeight: "100vh",
      fontFamily: "Inter, system-ui, sans-serif", padding: "64px 24px" }}>
      <section style={{ maxWidth: 1080, margin: "0 auto" }}>
        <p style={{ letterSpacing: "0.28em", color: C.eclipse, fontWeight: 700, fontSize: 12 }}>
          TRINITY · JARVIS
        </p>
        <h1 style={{ fontFamily: "Fraunces, Georgia, serif", fontSize: 56, lineHeight: 1.05 }}>
          Talk. Approve. <span style={{ color: C.gold }}>Grow.</span>
        </h1>
        <p style={{ fontSize: 20, color: C.smoke, maxWidth: 680 }}>
          Deterministic commands answer instantly; free-form becomes a governed
          mission with read-back evidence. Spend, publish and send always wait
          for your exact one-tap approval.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))",
          gap: 16, margin: "40px 0" }}>
          {cards.map(([n, v, d]) => (
            <article key={n} style={{ background: C.graphite, border: `1px solid ${C.border}`,
              borderRadius: 0, padding: 24 }}>
              <h2 style={{ margin: 0, fontSize: 13, letterSpacing: "0.18em", color: C.smoke }}>{n}</h2>
              <p style={{ fontFamily: "Fraunces, Georgia, serif", fontSize: 36, margin: "10px 0",
                color: n === "Verified revenue" ? C.gold : C.ivory }}>{v}</p>
              <p style={{ color: C.smoke, margin: 0 }}>{d}</p>
            </article>))}
        </div>
        <p role="note" style={{ color: C.smoke }}>
          Sandbox contract: live bridge, push/ringing (BT-08/21) and staging
          login remain gated. Production NO-GO · live-verified 0%.
        </p>
      </section>
    </main>
  );
}
