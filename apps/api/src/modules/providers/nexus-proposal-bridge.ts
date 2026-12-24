import { createHash } from "node:crypto";
import {
  parseToolProposals, validateToolProposal,
  type ToolPolicy, type ToolProposal,
} from "./claude-contract.js";

/**
 * NEXUS proposal bridge: the only path from model-emitted tool proposals
 * (Claude or any replaceable provider) toward execution. The bridge never
 * executes. It parses strictly, validates against policy, deduplicates by
 * idempotency key, decrements the prepaid budget across the batch, and
 * emits hash-chained execution receipts. Only validated proposals are
 * queued as `awaiting_nexus`; NEXUS remains the sole execution authority.
 */

export interface QueuedProposal {
  proposal: ToolProposal;
  status: "awaiting_nexus";
  receiptHash: string;
}

export interface RejectedProposal {
  tool: string;
  idempotencyKey: string;
  reason: string;
  receiptHash: string;
}

export interface ExecutionReceipt {
  seq: number;
  atMs: number;
  businessId: string;
  tool: string;
  idempotencyKey: string;
  outcome: "queued" | "rejected" | "batch_rejected";
  reason?: string;
  reservationCents: number;
  prevHash: string;
  hash: string;
}

export interface BridgeResult {
  queued: QueuedProposal[];
  rejected: RejectedProposal[];
  receipts: ExecutionReceipt[];
  remainingBudgetCents: number;
}

const GENESIS = "genesis";

function receiptHash(r: Omit<ExecutionReceipt, "hash">): string {
  return createHash("sha256")
    .update(JSON.stringify([
      r.seq, r.atMs, r.businessId, r.tool, r.idempotencyKey,
      r.outcome, r.reason ?? "", r.reservationCents, r.prevHash,
    ]))
    .digest("hex");
}

export function verifyReceiptChain(receipts: readonly ExecutionReceipt[]): boolean {
  let prev = GENESIS;
  for (const [i, r] of receipts.entries()) {
    if (r.seq !== i || r.prevHash !== prev) return false;
    const { hash, ...rest } = r;
    if (receiptHash(rest) !== hash) return false;
    prev = hash;
  }
  return true;
}

/**
 * Ingest one model output batch. Fail-closed: malformed JSON rejects the
 * whole batch with a receipt; nothing is repaired into an action.
 * `seenIdempotencyKeys` carries keys from prior batches/missions so a
 * replayed proposal can never queue twice.
 */
export function ingestModelProposals(
  modelText: string,
  policy: ToolPolicy,
  seenIdempotencyKeys: ReadonlySet<string>,
  nowMs: number,
): BridgeResult {
  const receipts: ExecutionReceipt[] = [];
  const queued: QueuedProposal[] = [];
  const rejected: RejectedProposal[] = [];
  let remaining = policy.remainingBudgetCents;

  const emit = (
    tool: string, key: string, outcome: ExecutionReceipt["outcome"],
    reservationCents: number, reason?: string,
  ): string => {
    const base: Omit<ExecutionReceipt, "hash"> = {
      seq: receipts.length, atMs: nowMs, businessId: policy.businessId,
      tool, idempotencyKey: key, outcome, reservationCents,
      prevHash: receipts.at(-1)?.hash ?? GENESIS,
      ...(reason ? { reason } : {}),
    };
    const hash = receiptHash(base);
    receipts.push({ ...base, hash });
    return hash;
  };

  let proposals: ToolProposal[];
  try {
    proposals = parseToolProposals(modelText);
  } catch {
    emit("", "", "batch_rejected", 0, "malformed_model_output");
    return { queued, rejected, receipts, remainingBudgetCents: remaining };
  }

  const batchKeys = new Set<string>();
  for (const proposal of proposals) {
    const key = proposal.idempotencyKey;
    if (seenIdempotencyKeys.has(key) || batchKeys.has(key)) {
      const hash = emit(proposal.tool, key, "rejected", proposal.reservationCents, "duplicate_idempotency_key");
      rejected.push({ tool: proposal.tool, idempotencyKey: key, reason: "duplicate_idempotency_key", receiptHash: hash });
      continue;
    }
    batchKeys.add(key);
    const decision = validateToolProposal(proposal, { ...policy, remainingBudgetCents: remaining });
    if (!decision.allowed) {
      const hash = emit(proposal.tool, key, "rejected", proposal.reservationCents, decision.reason);
      rejected.push({ tool: proposal.tool, idempotencyKey: key, reason: decision.reason, receiptHash: hash });
      continue;
    }
    remaining -= proposal.reservationCents;
    const hash = emit(proposal.tool, key, "queued", proposal.reservationCents);
    queued.push({ proposal, status: "awaiting_nexus", receiptHash: hash });
  }
  return { queued, rejected, receipts, remainingBudgetCents: remaining };
}
