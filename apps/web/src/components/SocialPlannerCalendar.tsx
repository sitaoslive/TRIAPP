"use client";

import { useEffect, useRef, useState } from "react";
import type { SocialPublicationApproval, SocialPublicationCalendar } from "@triapp/contracts";
import { fetchSocialPublicationCalendar, requestSocialPublicationApproval } from "../lib/api-client";

function scheduledTime(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium", timeStyle: "short", timeZone: timezone,
    }).format(new Date(iso)) + " · " + timezone;
  } catch {
    return "Invalid schedule time";
  }
}

function RequestApproval({ base, workspaceId, token, scheduleId }: {
  base: string; workspaceId: string; token: string; scheduleId: string;
}) {
  const [approval, setApproval] = useState<SocialPublicationApproval | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function request() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(null);
    setApproval(null);
    try {
      const result = await requestSocialPublicationApproval(base, workspaceId, token, scheduleId, controller.signal);
      if (!controller.signal.aborted) setApproval(result);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Approval request unavailable");
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <>
    <button type="button" className="action-btn" onClick={() => void request()} disabled={busy}>
      {busy ? "Requesting review…" : "Request content approval"}
    </button>
    {error && <p role="alert">{error}</p>}
    {approval && <details>
      <summary role="status">Approval {approval.status} · Review in existing governance workflow</summary>
      <p style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{approval.summary}</p>
      <p className="muted">Expires: {approval.expiresAt} · Not published or dispatched.</p>
    </details>}
  </>;
}

/** Existing Studio panel; request only, no scheduler, provider call, or publication mutation. */
export function SocialPlannerCalendar({ base, workspaceId, token }: {
  base: string; workspaceId: string; token: string;
}) {
  const [calendar, setCalendar] = useState<SocialPublicationCalendar | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setCalendar(null);
    setError(null);
    void fetchSocialPublicationCalendar(base, workspaceId, token, controller.signal)
      .then(data => { if (!controller.signal.aborted) setCalendar(data); })
      .catch(err => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Calendar unavailable");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [base, workspaceId, token, retry]);
  return (
    <section aria-label="Social Planner calendar" style={{ marginTop: 18 }}>
      <div className="status-row">
        <h3>Social Planner calendar</h3>
        <button className="action-btn" type="button" disabled={loading}
          onClick={() => setRetry(value => value + 1)}>Refresh calendar</button>
      </div>
      <p className="muted">Local schedules, up to 100; scheduled items first. Provider receipts are historical, not a live refresh of GoHighLevel.</p>
      {loading && <p role="status">Loading calendar…</p>}
      {error && <p role="alert">{error}</p>}
      {calendar && calendar.items.length === 0 && <p className="muted">No publication schedules in this workspace.</p>}
      {calendar?.items.map(item => (
        <article key={item.id} style={{ borderTop: "1px solid #333", padding: "12px 0" }}>
          <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><strong>{item.caption}</strong></p>
          <p className="muted">{item.channel.replaceAll("_", " ")} · {scheduledTime(item.scheduledFor, item.timezone)}</p>
          <p className="muted" style={{ overflowWrap: "anywhere" }}>Destination account: {item.accountRef}</p>
          <div className="status-row">
            <span className="status-chip">Local: {item.status}</span>
            <span className="status-chip">{item.readback.state === "verified_published"
              ? "Provider status receipt verified" : "Provider publication unverified"}</span>
          </div>
          {item.readback.state === "verified_published" && (
            <p className="muted">Receipt: {scheduledTime(item.readback.verifiedAt, item.timezone)} · Account, caption, schedule and status only.</p>
          )}
          <p className="muted">Media and analytics not verified.</p>
          {item.status === "scheduled" && <RequestApproval base={base} workspaceId={workspaceId} token={token} scheduleId={item.id} />}
        </article>
      ))}
    </section>
  );
}
