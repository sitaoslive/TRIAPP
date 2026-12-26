import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../db/types.js";

const sha256 = /^[a-f0-9]{64}$/;
export function agentArtifactDigest(result: Record<string, unknown>): string | null {
  if (!result || typeof result !== "object" || result.status !== "sentinel_verified_draft" || result.verifiedRevenue !== false ||
      typeof result.draft !== "string" || !result.draft.trim() ||
      typeof result.runId !== "string" || !result.runId ||
      typeof result.evidenceSha256 !== "string" || !sha256.test(result.evidenceSha256) ||
      typeof result.inspectionId !== "string" || !result.inspectionId ||
      typeof result.hermesSessionId !== "string" || !result.hermesSessionId) return null;
  const digest = createHash("sha256").update(JSON.stringify({
    draft: result.draft, runId: result.runId, evidenceSha256: result.evidenceSha256,
  })).digest("hex");
  return result.artifactHash === digest ? digest : null;
}

/** One verification path for NEXUS completion and every downstream handoff.
 * A manual inspection summary is not independently generated provenance. */
export async function verifyAgentArtifactEvidence(db: QueryExecutor, args: {
  workspaceId: string; jobId: string; missionId: string; agentId: string;
  actorUserId: string; result: Record<string, unknown>;
}): Promise<boolean> {
  const r = args.result;
  const digest = agentArtifactDigest(r);
  if (!digest) return false;
  const row = (await db.query<{ metadata_json: string }>(
    `SELECT a.metadata_json FROM quality_inspections q
     JOIN audit_logs a ON a.workspace_id=q.workspace_id AND a.resource_id=q.id
       AND a.id=$11 AND a.actor_id='SENTINEL_INDEPENDENT_V1'
       AND a.action='sentinel.artifact.evaluated' AND a.resource_type='quality_inspection' AND a.outcome='allowed'
     JOIN execution_traces t ON t.workspace_id=q.workspace_id AND t.id=$5 AND t.agent_id=$6
       AND t.status='completed' AND t.cost_cents=0 AND t.evidence_ref=$7
     JOIN hermes_sessions h ON h.workspace_id=q.workspace_id AND h.id=$8 AND h.mission_id=$9
       AND h.owner_user_id=$10 AND h.status='closed'
     WHERE q.id=$1 AND q.workspace_id=$2 AND q.target_id=$3 AND q.target_type='mission_output'
       AND q.passed=$4 AND q.inspector='SENTINEL'`,
    [String(r.inspectionId), args.workspaceId, args.jobId, true, String(r.runId), args.agentId,
      "sha256:" + r.evidenceSha256, String(r.hermesSessionId), args.missionId, args.actorUserId,
      "sentinel-independent:" + r.inspectionId])).rows[0];
  if (!row) return false;
  try {
    const proof = JSON.parse(row.metadata_json);
    return proof !== null && proof.artifactHash === digest && proof.producerAgent === args.agentId &&
      proof.targetId === args.jobId && proof.targetType === "mission_output" &&
      proof.evaluatorId === "SENTINEL_INDEPENDENT_V1";
  } catch { return false; }
}
