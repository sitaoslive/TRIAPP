// PETWISE premium experience surface (sandbox preview; nothing deployed/sold).
// Design tokens mirror apps/api petwise-completeness PETWISE_DESIGN.
const C = { ink: "#101613", forest: "#17352B", gold: "#C6A15B", ivory: "#F7F1E5",
  sage: "#9DB8A4", surface: "#FFFDF8", muted: "#6B7268" };
const lessons = [
  ["Day 1", "Welcome home: the first 24 hours"], ["Day 8", "Reading body language"],
  ["Day 15", "The daily rhythm that works"], ["Day 22", "Problem-solving without punishment"],
  ["Day 30", "Celebrate and plan ahead"],
];
export function PetwiseExperience() {
  return (
    <main style={{ background: C.ivory, color: C.ink, minHeight: "100vh",
      fontFamily: "Inter, system-ui, sans-serif", padding: "64px 24px" }}>
      <section style={{ maxWidth: 1080, margin: "0 auto" }}>
        <p style={{ letterSpacing: 3, color: C.gold, fontWeight: 700 }}>PETWISE · 30-DAY PROGRAM</p>
        <h1 style={{ fontFamily: "Fraunces, Georgia, serif", fontSize: 56, lineHeight: 1.05, maxWidth: 760 }}>
          Thirty days to a calmer, closer life with your pet.
        </h1>
        <p style={{ fontSize: 20, color: C.muted, maxWidth: 640 }}>
          A guided, education-first program in English and Spanish. No diagnosis, no
          prescriptions — urgent signs always go to your veterinarian.
        </p>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", margin: "32px 0" }}>
          {[["Flagship", "$19", "30-day program"], ["Life Pro bump", "$9", "sitter, travel, exports"],
            ["Academy upsell", "$47", "approved courses"]].map(([n, p, d]) => (
            <article key={n} style={{ background: C.surface, borderRadius: 20, padding: 24,
              boxShadow: "0 24px 60px rgba(16,22,19,.14)", minWidth: 220 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>{n}</h2>
              <p style={{ fontFamily: "Fraunces, Georgia, serif", fontSize: 40, margin: "8px 0" }}>{p}</p>
              <p style={{ color: C.muted, margin: 0 }}>{d} · test mode only</p>
            </article>))}
        </div>
        <section aria-label="Curriculum preview" style={{ background: C.forest, color: C.ivory,
          borderRadius: 20, padding: 32 }}>
          <h2 style={{ fontFamily: "Fraunces, Georgia, serif", marginTop: 0 }}>Your 30 days</h2>
          {lessons.map(([d, t]) => (
            <div key={d} style={{ display: "flex", gap: 16, padding: "12px 0",
              borderTop: `1px solid ${C.sage}` }}>
              <strong style={{ color: C.gold, minWidth: 64 }}>{d}</strong><span>{t}</span>
            </div>))}
          <p style={{ color: C.sage }}>Milestones on days 7 · 14 · 21 · 30 — worksheets and
            checklists for every lesson, EN/ES.</p>
        </section>
        <p role="note" style={{ marginTop: 24, color: C.muted }}>
          Preview only: PETWISE is not yet sellable. Final media, legal review and staging
          entitlement proof remain gated (quality ≥92, zero critical defects).
        </p>
      </section>
    </main>
  );
}
