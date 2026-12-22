"use client";

import { useEffect, useState } from "react";
import { DesignShowroomStudio } from "../../components/DesignShowroomStudio";
import {
  clearOwnerSession, loadOwnerSession, resolveShowroomShare,
  type ResolvedShowroomShare,
} from "../../lib/api-client";
import { structuredRows } from "../../lib/contract-coverage";

export default function ShowroomPage() {
  const [apiBaseUrl] = useState(
    process.env.NEXT_PUBLIC_TRIAPP_API_URL ?? "http://127.0.0.1:3001",
  );
  const [workspaceId, setWorkspaceId] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  // C-021: reuse the owner-console session (sessionStorage, expiring);
  // never ask the operator to paste a bearer <redacted> on a kiosk screen.
  useEffect(() => {
    const session = loadOwnerSession();
    if (session) { setBearerToken(session.token); setSessionExpiresAt(session.expiresAtEpochMs); }
  }, []);
  type ShareState =
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; share: ResolvedShowroomShare };
  const [shareState, setShareState] = useState<ShareState | null>(null);

  // A-018/C-013: a customer opening ?share=<token> resolves publicly —
  // no bearer token or workspace id required from the customer.
  useEffect(() => {
    const share = new URLSearchParams(window.location.search).get("share");
    if (!share) return;
    setShareState({ kind: "loading" });
    resolveShowroomShare(apiBaseUrl, share)
      .then((res) => setShareState({ kind: "ready", share: res.share }))
      .catch((err: unknown) =>
        setShareState({
          kind: "error",
          message: err instanceof Error ? `Share unavailable: ${err.message}` : "Share unavailable.",
        }),
      );
  }, [apiBaseUrl]);

  if (shareState) {
    return (
      <main style={{ maxWidth: 900, margin: "0 auto", padding: 24, color: "#f4f4f6" }}>
        <h1>Shared design proposal</h1>
        {shareState.kind === "loading" && <p role="status">Resolving shared proposal…</p>}
        {shareState.kind === "error" && <p role="alert">{shareState.message}</p>}
        {shareState.kind === "ready" && (
          <>
            <p role="status">
              Read-only proposal · expires {new Date(shareState.share.expiresAt).toLocaleString()}
            </p>
            <table aria-label="Shared proposal details" style={{ borderCollapse: "collapse", width: "100%" }}>
              <tbody>
                {structuredRows(shareState.share.snapshot).map((row, index) => (
                  <tr key={`${row.label}-${index}`}>
                    <th scope="row" style={{ textAlign: "left", padding: "6px 12px 6px 0", verticalAlign: "top" }}>
                      {row.label || "Proposal"}
                    </th>
                    <td style={{ padding: "6px 0" }}>{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: 24, color: "#f4f4f6" }}>
      <p role="status" aria-live="polite">
        {bearerToken && sessionExpiresAt
          ? `Owner session active until ${new Date(sessionExpiresAt).toLocaleTimeString()}.`
          : "No owner session in this tab — log in from the owner console first (fail-closed)."}
      </p>
      <form
        onSubmit={(e) => e.preventDefault()}
        style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap", alignItems: "end" }}
      >
        <label style={{ flex: 1, minWidth: 220 }}>
          Workspace ID
          <input
            type="text" placeholder="Workspace ID" value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)} aria-label="Workspace ID"
            style={{ width: "100%", padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
          />
        </label>
        {bearerToken && (
          <button
            type="button"
            onClick={() => { clearOwnerSession(); setBearerToken(""); setSessionExpiresAt(null); setWorkspaceId(""); }}
            style={{ padding: "8px 14px", borderRadius: 6, background: "#1e2430", color: "#f87171", border: "1px solid #475569", cursor: "pointer" }}
          >
            Log out
          </button>
        )}
      </form>
      <DesignShowroomStudio
        apiBaseUrl={apiBaseUrl} workspaceId={workspaceId} bearerToken={bearerToken}
        onPrivacyWipe={() => { clearOwnerSession(); setBearerToken(""); setSessionExpiresAt(null); setWorkspaceId(""); }}
      />
    </main>
  );
}
