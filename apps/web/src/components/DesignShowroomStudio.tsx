"use client";

import { useCallback, useState } from "react";
import {
  createShowroomShareQr,
  fetchShowroomCatalog,
  recommendShowroomLayout,
  saveShowroomSession,
  type ShowroomCatalogResponse,
  type ShowroomRecommendationResponse,
} from "../lib/api-client";

export interface DesignShowroomStudioProps {
  apiBaseUrl: string;
  workspaceId: string;
  bearerToken: string;
}

export function DesignShowroomStudio({
  apiBaseUrl,
  workspaceId,
  bearerToken,
}: DesignShowroomStudioProps) {
  const [brandPreset, setBrandPreset] = useState<"atome_design" | "only_home_demo">("atome_design");
  const [roomCategory, setRoomCategory] = useState("Sala");
  const [style, setStyle] = useState("Orgánico moderno");
  const [conceptTier, setConceptTier] = useState<"Esencial" | "Equilibrio" | "Signature">("Equilibrio");
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [budgetAmount, setBudgetAmount] = useState(4000);
  const [strictBudget, setStrictBudget] = useState(true);
  const [styleNotes, setStyleNotes] = useState("");
  const [catalogData, setCatalogData] = useState<ShowroomCatalogResponse | null>(null);
  const [recommendation, setRecommendation] = useState<ShowroomRecommendationResponse["recommendation"] | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [shareMeta, setShareMeta] = useState<{ shareId: string; expiresAt: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState("Select a brand preset and click Generate 2D Proposal.");
  const [busy, setBusy] = useState(false);

  const handlePresetChange = (nextPreset: "atome_design" | "only_home_demo") => {
    setBrandPreset(nextPreset);
    setBudgetAmount(nextPreset === "only_home_demo" ? 8000000 : 4000);
    setRecommendation(null);
    setSessionId(null);
    setQrDataUrl(null);
    setShareMeta(null);
  };

  const handleLoadAndRecommend = useCallback(async () => {
    if (!workspaceId || !bearerToken) {
      setStatusMessage("Workspace ID and authenticated session token are required.");
      return;
    }
    setBusy(true);
    try {
      const cat = await fetchShowroomCatalog(apiBaseUrl, workspaceId, brandPreset, bearerToken);
      setCatalogData(cat);
      const rec = await recommendShowroomLayout(
        apiBaseUrl,
        {
          workspaceId,
          brandPreset,
          roomCategory,
          style,
          conceptTier,
          budgetAmount,
          strictBudget,
          paletteIndex,
          styleNotes,
        },
        bearerToken,
      );
      setRecommendation(rec.recommendation);
      setStatusMessage(rec.recommendation.summary);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Showroom recommendation failed.");
    } finally {
      setBusy(false);
    }
  }, [apiBaseUrl, workspaceId, bearerToken, brandPreset, roomCategory, style, conceptTier, budgetAmount, strictBudget, paletteIndex, styleNotes]);

  const handleSaveAndShareQr = useCallback(async () => {
    if (!recommendation || recommendation.recommendedItems.length === 0) return;
    setBusy(true);
    try {
      const saved = await saveShowroomSession(
        apiBaseUrl,
        {
          workspaceId,
          brandPreset,
          style,
          paletteIndex,
          budgetAmount,
          strictBudget,
          conceptTier,
          rooms: [{ id: "main-room", category: roomCategory }],
          items: recommendation.recommendedItems.map((it) => ({
            id: it.id,
            roomId: "main-room",
            quantity: 1,
            selected: true,
          })),
          notes: styleNotes,
        },
        bearerToken,
      );
      setSessionId(saved.session.id);

      const shared = await createShowroomShareQr(
        apiBaseUrl,
        { workspaceId, sessionId: saved.session.id, ttlHours: 168 },
        bearerToken,
      );
      const QRCode = await import("qrcode");
      const shareUrl = `${typeof window !== "undefined" ? window.location.origin : "https://trinityai.studio"}/showroom?share=${encodeURIComponent(shared.share.shareToken)}`;
      const dataUrl = await QRCode.toDataURL(shareUrl, { width: 180, margin: 1 });
      setQrDataUrl(dataUrl);
      setShareMeta({ shareId: shared.share.shareId, expiresAt: shared.share.expiresAt });
      setStatusMessage(`Saved revision v${saved.session.revision} & generated immutable read-only QR link.`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to save or share showroom proposal.");
    } finally {
      setBusy(false);
    }
  }, [apiBaseUrl, workspaceId, bearerToken, brandPreset, style, paletteIndex, budgetAmount, strictBudget, conceptTier, roomCategory, recommendation, styleNotes]);

  const handleDownloadPdf = useCallback(async () => {
    if (!recommendation) return;
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const brandTitle = brandPreset === "only_home_demo" ? "ONLY HOME · DEMO" : "ATOMÉ DESIGN · TRINITY STUDIO";
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text(brandTitle, 44, 52);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Propuesta ${conceptTier} · ${style} · ${roomCategory}`, 44, 72);
    doc.text(`Total: ${recommendation.totalPrice.toLocaleString("en-US")} ${recommendation.currency}`, 44, 90);

    let y = 122;
    for (const item of recommendation.recommendedItems) {
      doc.text(`• [${item.sku}] ${item.name} — ${item.price.toLocaleString("en-US")} ${recommendation.currency}`, 44, y);
      y += 18;
    }
    y += 12;
    doc.setFont("helvetica", "bold");
    doc.text(recommendation.layoutTitle, 44, y);
    y += 16;
    doc.setFont("helvetica", "normal");
    doc.text(recommendation.layoutFlowTip, 44, y, { maxWidth: 500 });
    doc.save(`${brandPreset}-${conceptTier.toLowerCase()}-proposal.pdf`);
  }, [recommendation, brandPreset, conceptTier, style, roomCategory]);

  return (
    <section
      style={{
        background: "#111318",
        border: "1px solid #262b36",
        borderRadius: 14,
        padding: 20,
        color: "#f4f4f6",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>White-Label AI Design Showroom</h2>
          <p style={{ margin: "4px 0 0", color: "#9aa3b2", fontSize: 13 }}>
            Workspace-isolated configurator · Strict budget guard · 2D spatial layout · Immutable QR &amp; PDF export
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() => handlePresetChange("atome_design")}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #334155",
              background: brandPreset === "atome_design" ? "#2563eb" : "#1e2430",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            Atomé Design (USD)
          </button>
          <button
            type="button"
            onClick={() => handlePresetChange("only_home_demo")}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #334155",
              background: brandPreset === "only_home_demo" ? "#4f5d44" : "#1e2430",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            Only Home Demo (COP)
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 16 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Room
          <select value={roomCategory} onChange={(e) => setRoomCategory(e.target.value)} style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}>
            {(catalogData?.rooms ?? ["Sala", "Comedor", "Dormitorio", "Estudio", "Garden"]).map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Style
          <select value={style} onChange={(e) => setStyle(e.target.value)} style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}>
            <option value="Orgánico moderno">Orgánico moderno</option>
            <option value="Minimalista">Minimalista</option>
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Concept Tier
          <select value={conceptTier} onChange={(e) => setConceptTier(e.target.value as "Esencial" | "Equilibrio" | "Signature")} style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}>
            <option value="Esencial">Esencial</option>
            <option value="Equilibrio">Equilibrio</option>
            <option value="Signature">Signature</option>
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Budget ({brandPreset === "only_home_demo" ? "COP" : "USD"})
          <input
            type="number"
            value={budgetAmount}
            onChange={(e) => setBudgetAmount(Math.max(100, Number(e.target.value) || 0))}
            style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Palette Index (0–5)
          <input
            type="number"
            min={0}
            max={5}
            value={paletteIndex}
            onChange={(e) => setPaletteIndex(Math.min(5, Math.max(0, Number(e.target.value) || 0)))}
            style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
          />
        </label>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={strictBudget} onChange={(e) => setStrictBudget(e.target.checked)} />
          Strict Budget Lock
        </label>
        <input
          type="text"
          placeholder="Client notes (e.g., luz cálida, roble, bouclé marfil)"
          value={styleNotes}
          onChange={(e) => setStyleNotes(e.target.value)}
          style={{ flex: 1, minWidth: 220, padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleLoadAndRecommend()}
          style={{ padding: "9px 16px", borderRadius: 8, background: "#10b981", color: "#052e16", fontWeight: 600, border: "none", cursor: "pointer" }}
        >
          {busy ? "Working..." : "Generate 2D Proposal"}
        </button>
      </div>

      <p style={{ marginTop: 12, fontSize: 13, color: "#cbd5e1" }}>{statusMessage}</p>

      {recommendation && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 16 }}>
          <div style={{ background: "#171b24", padding: 14, borderRadius: 10, border: "1px solid #2a3140" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>
              Selected Verified Catalog Items ({recommendation.totalPrice.toLocaleString("en-US")} {recommendation.currency})
            </h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
              {recommendation.recommendedItems.map((item) => (
                <li key={item.id}>
                  <strong>{item.name}</strong> ({item.sku}) — {item.price.toLocaleString("en-US")} {recommendation.currency}
                </li>
              ))}
            </ul>
            <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveAndShareQr()}
                style={{ padding: "8px 14px", borderRadius: 8, background: "#3b82f6", color: "#fff", border: "none", cursor: "pointer" }}
              >
                Save &amp; Create Immutable QR
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPdf()}
                style={{ padding: "8px 14px", borderRadius: 8, background: "#334155", color: "#fff", border: "none", cursor: "pointer" }}
              >
                Export Branded PDF
              </button>
            </div>
            {qrDataUrl && shareMeta && (
              <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 12 }}>
                <img src={qrDataUrl} alt="Immutable Read-Only Showroom QR" width={110} height={110} style={{ borderRadius: 8 }} />
                <div style={{ fontSize: 12, color: "#94a3b8" }}>
                  <div>Session: {sessionId}</div>
                  <div>Share ID: {shareMeta.shareId}</div>
                  <div>Expires: {shareMeta.expiresAt}</div>
                </div>
              </div>
            )}
          </div>

          <div style={{ background: "#171b24", padding: 14, borderRadius: 10, border: "1px solid #2a3140" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>{recommendation.layoutTitle}</h3>
            <div style={{ position: "relative", width: "100%", height: 220, background: "#0d1016", borderRadius: 8, border: "1px dashed #334155", overflow: "hidden" }}>
              {recommendation.layoutZones.map((z, idx) => (
                <div
                  key={`${z.label}-${idx}`}
                  title={z.placementNote}
                  style={{
                    position: "absolute",
                    left: `${z.x}%`,
                    top: `${z.y}%`,
                    width: `${z.w}%`,
                    height: `${z.h}%`,
                    transform: `rotate(${z.rotation}deg)`,
                    background: z.category === "Circulación" ? "rgba(16,185,129,0.18)" : "rgba(59,130,246,0.28)",
                    border: z.category === "Circulación" ? "1px dashed #10b981" : "1px solid #60a5fa",
                    borderRadius: 6,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 11,
                    padding: 4,
                    textAlign: "center",
                  }}
                >
                  {z.label}
                </div>
              ))}
            </div>
            <p style={{ margin: "8px 0 0", fontSize: 12, color: "#94a3b8" }}>{recommendation.layoutFlowTip}</p>
          </div>
        </div>
      )}
    </section>
  );
}
