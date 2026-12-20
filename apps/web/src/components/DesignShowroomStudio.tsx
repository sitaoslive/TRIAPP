"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  analyzeShowroomRoom,
  convertShowroomToLeadAndOrder,
  createShowroomShareQr,
  fetchShowroomCatalog,
  recommendShowroomLayout,
  saveShowroomSession,
  type ShowroomCatalogResponse,
  type ShowroomRecommendationResponse,
} from "../lib/api-client";

const SHOWROOM_IDLE_MS = 15 * 60 * 1000;
const ALLOWED_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const DEFAULT_PALETTES = [
  { index: 0, name: "Neutros cálidos", colors: ["#F7F4EE", "#EAE2D5", "#D6C5B0", "#A68A6E", "#5C4736"] },
  { index: 1, name: "Neutros claros", colors: ["#FAF8F5", "#EFECE6", "#DDD6CA", "#C9B99F", "#A99272"] },
  { index: 2, name: "Tonos tierra", colors: ["#F4EFE6", "#D9C7B0", "#B97355", "#7B5B45", "#4D392C"] },
  { index: 3, name: "Verde natural", colors: ["#F7F4EE", "#D8C8B4", "#6B7B5A", "#9E8266", "#584434"] },
  { index: 4, name: "Contrastes modernos", colors: ["#F7F4EE", "#DDD5C8", "#A39D94", "#55524E", "#292725"] },
  { index: 5, name: "Monocromático", colors: ["#FAF8F5", "#EFEBE4", "#DFD8CE", "#C8BEB1", "#8F8478"] },
];

export interface DesignShowroomStudioProps {
  apiBaseUrl: string;
  workspaceId: string;
  bearerToken: string;
  /** C-014 kiosk wipe also clears parent session/workspace state. */
  onPrivacyWipe?: () => void;
}

export function DesignShowroomStudio({
  apiBaseUrl,
  workspaceId,
  bearerToken,
  onPrivacyWipe,
}: DesignShowroomStudioProps) {
  const [brandPreset, setBrandPreset] = useState<"atome_design" | "only_home_demo">("atome_design");
  const [kioskMode, setKioskMode] = useState(false);
  const [roomCategory, setRoomCategory] = useState("Sala");
  const [style, setStyle] = useState("Orgánico moderno");
  const [conceptTier, setConceptTier] = useState<"Esencial" | "Equilibrio" | "Signature">("Equilibrio");
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [budgetAmount, setBudgetAmount] = useState(4000);
  const [strictBudget, setStrictBudget] = useState(true);
  const [styleNotes, setStyleNotes] = useState("");
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoRotation, setPhotoRotation] = useState(0);
  const [roomAnalysisNote, setRoomAnalysisNote] = useState<string | null>(null);
  const [catalogData, setCatalogData] = useState<ShowroomCatalogResponse | null>(null);
  const [recommendation, setRecommendation] = useState<ShowroomRecommendationResponse["recommendation"] | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [shareMeta, setShareMeta] = useState<{ shareId: string; expiresAt: string } | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [consentGranted, setConsentGranted] = useState(false);
  const [photoConsent, setPhotoConsent] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [statusMessage, setStatusMessage] = useState("Select a brand preset and click Generate 2D Proposal.");
  const [busy, setBusy] = useState(false);

  const resetShowroomPrivacy = useCallback(() => {
    // C-014 full kiosk wipe: catalog, budget, preset, file DOM, session.
    setCatalogData(null);
    setBrandPreset("atome_design");
    setBudgetAmount(4000);
    setStrictBudget(true);
    setRoomCategory("Sala");
    setStyle("Orgánico moderno");
    setConceptTier("Equilibrio");
    setPaletteIndex(0);
    setPhotoConsent(false);
    if (photoInputRef.current) photoInputRef.current.value = "";
    onPrivacyWipe?.();
    setStyleNotes("");
    setPhotoPreviewUrl(null);
    setPhotoRotation(0);
    setRoomAnalysisNote(null);
    setRecommendation(null);
    setSessionId(null);
    setQrDataUrl(null);
    setShareMeta(null);
    setCustomerName("");
    setCustomerEmail("");
    setCustomerPhone("");
    setConsentGranted(false);
    setStatusMessage("Showroom session reset cleanly (privacy wipe completed).");
  }, [onPrivacyWipe]);

  useEffect(() => {
    if (!kioskMode) return;
    let timer = setTimeout(resetShowroomPrivacy, SHOWROOM_IDLE_MS);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(resetShowroomPrivacy, SHOWROOM_IDLE_MS);
    };
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, [kioskMode, resetShowroomPrivacy]);

  const handlePresetChange = (nextPreset: "atome_design" | "only_home_demo") => {
    setBrandPreset(nextPreset);
    setBudgetAmount(nextPreset === "only_home_demo" ? 8000000 : 4000);
    setRecommendation(null);
    setSessionId(null);
    setQrDataUrl(null);
    setShareMeta(null);
  };

  const handlePhotoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_PHOTO_TYPES.has(file.type) || file.size > MAX_PHOTO_BYTES) {
      setStatusMessage("Invalid photo: only JPEG/PNG/WebP up to 10 MB are accepted.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPhotoPreviewUrl(typeof reader.result === "string" ? reader.result : null);
      setPhotoRotation(0);
      setStatusMessage("Room photo staged locally. It is sent ONLY if you tick photo consent below; without an authorized vision provider the server blocks analysis (fail-closed, never faked).");
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeRoom = useCallback(async () => {
    if (!workspaceId || !bearerToken) {
      setStatusMessage("Workspace ID and authenticated session token are required.");
      return;
    }
    setBusy(true);
    try {
      const res = await analyzeShowroomRoom(
        apiBaseUrl,
        {
          workspaceId,
          currentRoom: roomCategory,
          notes: styleNotes,
          // C-014: photo leaves the browser ONLY with explicit consent,
          // and the server fails closed if no vision provider is authorized.
          ...(photoPreviewUrl && photoConsent
            ? { photoDataUrl: photoPreviewUrl, consentGranted: true }
            : { hasPhoto: Boolean(photoPreviewUrl) }),
        },
        bearerToken,
      );
      setRoomCategory(res.analysis.detectedRoom);
      setStyle(res.analysis.detectedStyle);
      setPaletteIndex(res.analysis.suggestedPaletteIndex);
      setRoomAnalysisNote(`${res.analysis.lighting} · ${res.analysis.materials.join(", ")} (${res.analysis.confidence})`);
      setStatusMessage(res.analysis.reason);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Room analysis failed.");
    } finally {
      setBusy(false);
    }
  }, [apiBaseUrl, workspaceId, bearerToken, roomCategory, styleNotes, photoPreviewUrl, photoConsent]);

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

  const handleConvertLead = useCallback(async () => {
    if (!sessionId) {
      setStatusMessage("Save the showroom proposal first before capturing a Customer 360 lead.");
      return;
    }
    setBusy(true);
    try {
      const res = await convertShowroomToLeadAndOrder(
        apiBaseUrl,
        {
          workspaceId,
          sessionId,
          customerName,
          customerEmail,
          ...(customerPhone.trim() ? { customerPhone: customerPhone.trim() } : {}),
          consentGranted,
        },
        bearerToken,
      );
      setStatusMessage(`Customer 360 lead captured (${res.conversion.customerId}) · status: ${res.conversion.status}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Lead conversion failed.");
    } finally {
      setBusy(false);
    }
  }, [apiBaseUrl, workspaceId, bearerToken, sessionId, customerName, customerEmail, customerPhone, consentGranted]);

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

  const palettes = catalogData?.palettes ?? DEFAULT_PALETTES;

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
            Workspace-isolated configurator · Notes-based suggestion (photo vision only via authorized provider) · 2D layout · Immutable QR · PDF &amp; Customer 360 bridge
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            aria-pressed={brandPreset === "atome_design"} onClick={() => handlePresetChange("atome_design")}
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
            aria-pressed={brandPreset === "only_home_demo"} onClick={() => handlePresetChange("only_home_demo")}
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
          <button
            type="button"
            aria-pressed={kioskMode} onClick={() => setKioskMode((v) => !v)}
            style={{
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid #334155",
              background: kioskMode ? "#b45309" : "#1e2430",
              color: "#fff",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            {kioskMode ? "Kiosk Privacy: ON (15m)" : "Kiosk Privacy: OFF"}
          </button>
          <button
            type="button"
            onClick={resetShowroomPrivacy}
            style={{
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid #475569",
              background: "#1e2430",
              color: "#f87171",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            Reset Showroom
          </button>
        </div>
      </div>

      {/* Room Photo Prep & Vision Analysis */}
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 14, padding: 12, background: "#171b24", borderRadius: 10, border: "1px solid #262e3d" }}>
        <label htmlFor="showroom-photo">Room photo</label><input id="showroom-photo" ref={photoInputRef} aria-label="Room photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoUpload} style={{ fontSize: 12 }} />
        {photoPreviewUrl && (
          <>
            <img
              src={photoPreviewUrl}
              alt="Room preview"
              width={64}
              height={48}
              style={{ objectFit: "cover", borderRadius: 6, transform: `rotate(${photoRotation}deg)` }}
            />
            <button
              type="button"
              onClick={() => setPhotoRotation((r) => (r + 90) % 360)}
              style={{ padding: "6px 10px", borderRadius: 6, background: "#334155", color: "#fff", border: "none", fontSize: 12, cursor: "pointer" }}
            >
              Rotate 90° ({photoRotation}°)
            </button>
          </>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleAnalyzeRoom()}
          style={{ padding: "7px 12px", borderRadius: 6, background: "#6366f1", color: "#fff", border: "none", fontSize: 12, cursor: "pointer" }}
        >
          {photoPreviewUrl && photoConsent ? "Send Photo to Authorized Vision Provider" : "Suggest from Notes (no photo analysis)"}
        </button>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <input type="checkbox" checked={photoConsent} onChange={(e) => setPhotoConsent(e.target.checked)} />
          I consent to send this photo to the authorized vision provider
        </label>
        {roomAnalysisNote && <span style={{ fontSize: 12, color: "#a5b4fc" }}>{roomAnalysisNote}</span>}
      </div>

      {/* Palette Swatches */}
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        {palettes.map((p) => (
          <button
            key={p.index}
            type="button"
            aria-pressed={paletteIndex === p.index} aria-label={`Palette ${p.name}`} onClick={() => setPaletteIndex(p.index)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 10px",
              borderRadius: 8,
              border: paletteIndex === p.index ? "2px solid #10b981" : "1px solid #303848",
              background: "#171b24",
              color: "#e2e8f0",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            <span style={{ display: "inline-flex", gap: 2 }}>
              {p.colors.slice(0, 4).map((hex) => (
                <span key={hex} style={{ width: 10, height: 10, borderRadius: 99, background: hex, display: "inline-block" }} />
              ))}
            </span>
            {p.name}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginTop: 14 }}>
        <label htmlFor="showroom-room" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Room
          <select id="showroom-room" name="roomCategory" value={roomCategory} onChange={(e) => setRoomCategory(e.target.value)} style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}>
            {(catalogData?.rooms ?? ["Sala", "Comedor", "Dormitorio", "Estudio", "Garden"]).map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </label>
        <label htmlFor="showroom-style" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Style
          <select id="showroom-style" name="style" value={style} onChange={(e) => setStyle(e.target.value)} style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}>
            <option value="Orgánico moderno">Orgánico moderno</option>
            <option value="Minimalista">Minimalista</option>
          </select>
        </label>
        <label htmlFor="showroom-concept" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Concept Tier
          <select id="showroom-concept" name="conceptTier" value={conceptTier} onChange={(e) => setConceptTier(e.target.value as "Esencial" | "Equilibrio" | "Signature")} style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}>
            <option value="Esencial">Esencial</option>
            <option value="Equilibrio">Equilibrio</option>
            <option value="Signature">Signature</option>
          </select>
        </label>
        <label htmlFor="showroom-budget" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          Budget ({brandPreset === "only_home_demo" ? "COP" : "USD"})
          <input
            id="showroom-budget" name="budgetAmount" type="number" min={100} required
            aria-describedby="showroom-budget-hint"
            value={budgetAmount}
            onChange={(e) => setBudgetAmount(Math.max(100, Number(e.target.value) || 0))}
            style={{ padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
          />
        </label>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={strictBudget} onChange={(e) => setStrictBudget(e.target.checked)} />
          Strict Budget Lock
        </label>
        <label htmlFor="showroom-notes" style={{ flex: 1, minWidth: 220, fontSize: 12 }}>Client notes
        <input
          id="showroom-notes" name="styleNotes" type="text" maxLength={1000}
          placeholder="Client notes (e.g., luz cálida, roble, bouclé marfil)"
          value={styleNotes}
          onChange={(e) => setStyleNotes(e.target.value)}
          style={{ width: "100%", padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
        /></label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleLoadAndRecommend()}
          style={{ padding: "9px 16px", borderRadius: 8, background: "#10b981", color: "#052e16", fontWeight: 600, border: "none", cursor: "pointer" }}
        >
          {busy ? "Working..." : "Generate 2D Proposal"}
        </button>
      </div>

      <p role="status" aria-live="polite" aria-busy={busy} style={{ marginTop: 12, fontSize: 13, color: "#cbd5e1" }}>{statusMessage}</p><span id="showroom-budget-hint" style={{ fontSize: 11, color: "#94a3b8" }}>Minimum 100; strict lock never exceeds it.</span>

      {recommendation && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginTop: 16 }}>
          <div style={{ background: "#171b24", padding: 14, borderRadius: 10, border: "1px solid #2a3140" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>
              Verified Catalog Selection ({recommendation.totalPrice.toLocaleString("en-US")} {recommendation.currency})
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
            {sessionId && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #262e3d", display: "flex", flexDirection: "column", gap: 8 }}>
                <strong style={{ fontSize: 13 }}>Convert to Customer 360 Lead (Consent-Gated)</strong>
                <label htmlFor="customer-name">Customer full name<input id="customer-name" name="customerName" type="text" required autoComplete="name" placeholder="Customer full name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} style={{ padding: 7, borderRadius: 6, background: "#111318", color: "#fff", border: "1px solid #303848", fontSize: 12 }} /></label>
                <label htmlFor="customer-email">Customer email<input id="customer-email" name="customerEmail" type="email" required autoComplete="email" placeholder="Customer email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} style={{ padding: 7, borderRadius: 6, background: "#111318", color: "#fff", border: "1px solid #303848", fontSize: 12 }} /></label>
                <label htmlFor="customer-phone">WhatsApp / Phone (optional)<input id="customer-phone" name="customerPhone" type="tel" autoComplete="tel" placeholder="WhatsApp / Phone (optional)" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} style={{ padding: 7, borderRadius: 6, background: "#111318", color: "#fff", border: "1px solid #303848", fontSize: 12 }} /></label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={consentGranted} onChange={(e) => setConsentGranted(e.target.checked)} />
                  Customer granted explicit contact &amp; proposal consent
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConvertLead()}
                  style={{ padding: "8px 12px", borderRadius: 8, background: "#059669", color: "#fff", border: "none", cursor: "pointer", fontSize: 12, fontWeight: 600 }}
                >
                  Capture Lead in Customer 360
                </button>
              </div>
            )}
          </div>

          <div style={{ background: "#171b24", padding: 14, borderRadius: 10, border: "1px solid #2a3140" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>{recommendation.layoutTitle}</h3>
            <div style={{ position: "relative", width: "100%", height: 240, background: "#0d1016", borderRadius: 8, border: "1px dashed #334155", overflow: "hidden" }}>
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
