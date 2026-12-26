import type { QueryExecutor } from "../../db/types.js";

export const SOCIAL_PUBLICATION_APPROVAL_ACTIONS = new Set([
  "job:social.publishing", "workflow:social.publishing", "schedule:social.publishing",
]);

type PublicationApprovalPayload = {
  campaignId: string; channel: string; ghlAccountRef: string; approvedAssetId: string;
  approvedAssetVersion: number; assetSha256: string; caption: string;
  scheduledForIso: string; timezone: string;
};

/** One canonical snapshot for both approval issuance and execution. The optional
 * row lock serializes issuance for a schedule on PostgreSQL; SQLite uses a write
 * transaction. A later edit still invalidates the fingerprint at execution. */
export async function readPublicationApprovalSnapshot(
  db: QueryExecutor, workspaceId: string, postId: string, lock = false,
): Promise<{ ok: true; payload: PublicationApprovalPayload } |
  { ok: false; code: "PUBLICATION_NOT_FOUND" | "PUBLICATION_STATE_INVALID" | "APPROVAL_PAYLOAD_MISMATCH"; message: string }> {
  const row = (await db.query<{
    status: string; external_post_id: string | null; campaign_id: string; channel: string;
    ghl_account_ref: string; approved_asset_id: string; approved_asset_version: number | string;
    caption: string; scheduled_for: string; timezone: string; sha256_checksum: string;
  }>(
    `SELECT p.status, p.external_post_id, p.campaign_id, p.channel, p.ghl_account_ref, p.approved_asset_id,
            p.approved_asset_version, p.caption, p.scheduled_for, p.timezone, a.sha256_checksum
     FROM publication_schedules p
     JOIN creative_campaigns c ON c.id=p.campaign_id AND c.workspace_id=p.workspace_id
     JOIN private_assets a ON a.id=p.approved_asset_id AND a.workspace_id=p.workspace_id
       AND a.version=p.approved_asset_version AND a.deleted_at IS NULL
     WHERE p.id=$1 AND p.workspace_id=$2${lock ? " FOR UPDATE OF p" : ""}`, [postId, workspaceId])).rows[0];
  if (!row) return { ok: false, code: "PUBLICATION_NOT_FOUND", message: "Current publication and approved asset version not found in workspace" };
  if (row.status !== "scheduled" || row.external_post_id !== null) return { ok: false,
    code: "PUBLICATION_STATE_INVALID", message: "Only an unsubmitted scheduled publication can pass the gate" };
  if (!/^[a-f0-9]{64}$/i.test(row.sha256_checksum) || !Number.isFinite(Date.parse(row.scheduled_for))) return {
    ok: false, code: "APPROVAL_PAYLOAD_MISMATCH", message: "Publication lacks a valid asset checksum or schedule time" };
  return { ok: true, payload: { campaignId: row.campaign_id, channel: row.channel,
    ghlAccountRef: row.ghl_account_ref, approvedAssetId: row.approved_asset_id,
    approvedAssetVersion: Number(row.approved_asset_version), assetSha256: row.sha256_checksum,
    caption: row.caption, scheduledForIso: new Date(row.scheduled_for).toISOString(), timezone: row.timezone } };
}
