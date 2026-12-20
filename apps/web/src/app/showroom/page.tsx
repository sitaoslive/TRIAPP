"use client";

import { useEffect, useState } from "react";
import { DesignShowroomStudio } from "../../components/DesignShowroomStudio";
import { resolveShowroomShare } from "../../lib/api-client";

export default function ShowroomPage() {
  const [apiBaseUrl] = useState(
    process.env.NEXT_PUBLIC_TRIAPP_API_URL ?? "http://127.0.0.1:3001",
  );
  const [workspaceId, setWorkspaceId] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [shareState, setShareState] = useState<string | null>(null);

  // A-018/C-013: a customer opening ?share=<token> resolves publicly —
  // no bearer token or workspace id required from the customer.
  useEffect(() => {
    const share = new URLSearchParams(window.location.search).get("share");
    if (!share) return;
    setShareState("Resolving shared proposal…");
    resolveShowroomShare(apiBaseUrl, share)
      .then((res) => setShareState(`Shared proposal: ${JSON.stringify(res.share).slice(0, 600)}`))
      .catch((err: unknown) =>
        setShareState(err instanceof Error ? `Share unavailable: ${err.message}` : "Share unavailable."),
      );
  }, [apiBaseUrl]);

  if (shareState) {
    return (
      <main style={{ maxWidth: 900, margin: "0 auto", padding: 24, color: "#f4f4f6" }}>
        <h1>Shared design proposal</h1>
        <p role="status">{shareState}</p>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: 24, color: "#f4f4f6" }}>
      <p>Owner studio — log in from the owner console; paste-free session is shared per tab.</p>
      <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <input
          type="text" placeholder="Workspace ID" value={workspaceId}
          onChange={(e) => setWorkspaceId(e.target.value)} aria-label="Workspace ID"
          style={{ flex: 1, minWidth: 220, padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
        />
        <input
          type="password" placeholder="Session token (from owner login)" value={bearerToken}
          onChange={(e) => setBearerToken(e.target.value)} aria-label="Session token"
          style={{ flex: 1, minWidth: 220, padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
        />
      </div>
      <DesignShowroomStudio apiBaseUrl={apiBaseUrl} workspaceId={workspaceId} bearerToken={bearerToken} />
    </main>
  );
}
