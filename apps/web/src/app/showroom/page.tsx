"use client";

import { useState } from "react";
import { DesignShowroomStudio } from "../../components/DesignShowroomStudio";

export default function ShowroomPage() {
  const [apiBaseUrl] = useState(
    process.env.NEXT_PUBLIC_TRIAPP_API_URL ?? "http://127.0.0.1:3001",
  );
  const [workspaceId, setWorkspaceId] = useState("");
  const [bearerToken, setBearerToken] = useState("");

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: 24, color: "#f4f4f6" }}>
      <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <input
          type="text"
          placeholder="Workspace ID"
          value={workspaceId}
          onChange={(e) => setWorkspaceId(e.target.value)}
          style={{ flex: 1, minWidth: 220, padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
        />
        <input
          type="password"
          placeholder="Bearer Token"
          value={bearerToken}
          onChange={(e) => setBearerToken(e.target.value)}
          style={{ flex: 1, minWidth: 220, padding: 8, borderRadius: 6, background: "#1b202b", color: "#fff", border: "1px solid #303848" }}
        />
      </div>
      <DesignShowroomStudio
        apiBaseUrl={apiBaseUrl}
        workspaceId={workspaceId}
        bearerToken={bearerToken}
      />
    </main>
  );
}
