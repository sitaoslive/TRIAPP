import { randomUUID } from "node:crypto";
import { ValidationError } from "../../errors/app-error.js";
import { approvalRequired, deriveIdempotencyKey } from "../integrations/http-client.js";

/**
 * Autonomous profit engine lifecycle (B-014):
 *   discover -> validate -> price -> launch_prep -> measure -> learn
 *
 * Truthfulness rules:
 *  - Every projected number is labelled basis:"estimate" with its assumptions.
 *  - Measured numbers only come from caller-supplied provider actuals with a
 *    named source; the engine never invents revenue. Baseline revenue is
 *    USD 0 until a verified payment source reports otherwise.
 *  - launch_prep requires explicit owner approval; nothing here spends,
 *    publishes or charges.
 */
export type ProfitStage = "discovered" | "validated" | "priced" | "launch_prepared" | "measuring" | "learned" | "rejected";

export interface ProfitEstimate {
  basis: "estimate";
  assumptions: string[];
  expectedUnitsPerMonth: number;
  priceCents: number;
  unitCostCents: number;
  monthlyRevenueCents: number;
  monthlyProfitCents: number;
  marginPercent: number;
  riskScore: number; // 0 (low) .. 100 (high), deterministic from inputs
  riskFactors: string[];
}

export interface ProfitActuals {
  source: string; // e.g. "stripe.webhook:checkout.session.completed"
  unitsSold: number;
  revenueCents: number;
  costCents: number;
  measuredAtIso: string;
}

export interface ProfitOpportunity {
  id: string;
  workspaceId: string;
  name: string;
  problem: string;
  audience: string;
  stage: ProfitStage;
  evidenceRefs: string[];
  estimate: ProfitEstimate | undefined;
  actuals: ProfitActuals[];
  /** Verified revenue only; starts at the USD 0 baseline. */
  verifiedRevenueCents: number;
  learnings: string[];
  createdAt: string;
  updatedAt: string;
}

const STAGE_ORDER: readonly ProfitStage[] = [
  "discovered", "validated", "priced", "launch_prepared", "measuring", "learned",
];

export class ProfitEngine {
  private readonly store = new Map<string, ProfitOpportunity>();
  private readonly byKey = new Map<string, string>();

  public discover(input: {
    workspaceId: string; name: string; problem: string; audience: string; idempotencyKey?: string;
  }): ProfitOpportunity {
    if (!input.workspaceId.trim() || !input.name.trim() || !input.problem.trim() || !input.audience.trim()) {
      throw new ValidationError("workspaceId, name, problem and audience are required");
    }
    const key = input.idempotencyKey ?? deriveIdempotencyKey([
      "profit.discover", input.workspaceId, input.name.trim().toLowerCase(),
    ]);
    const existingId = this.byKey.get(key);
    if (existingId) {
      const existing = this.store.get(existingId);
      if (existing) return existing;
    }
    const now = new Date().toISOString();
    const opp: ProfitOpportunity = {
      id: randomUUID(), workspaceId: input.workspaceId, name: input.name.trim(),
      problem: input.problem.trim(), audience: input.audience.trim(),
      stage: "discovered", evidenceRefs: [], estimate: undefined, actuals: [],
      verifiedRevenueCents: 0, learnings: [], createdAt: now, updatedAt: now,
    };
    this.store.set(opp.id, opp);
    this.byKey.set(key, opp.id);
    return opp;
  }

  public get(id: string): ProfitOpportunity {
    const opp = this.store.get(id);
    if (!opp) throw new ValidationError(`profit opportunity not found: ${id}`);
    return opp;
  }

  private requireStage(opp: ProfitOpportunity, stage: ProfitStage, action: string): void {
    if (opp.stage !== stage) {
      throw new ValidationError(`cannot ${action} from stage ${opp.stage}; requires ${stage}`);
    }
  }

  private touch(opp: ProfitOpportunity, stage: ProfitStage): ProfitOpportunity {
    opp.stage = stage;
    opp.updatedAt = new Date().toISOString();
    return opp;
  }

  /** Validation requires real evidence references, not assertions. */
  public validate(id: string, input: { evidenceRefs: string[]; demandSignal: string }): ProfitOpportunity {
    const opp = this.get(id);
    this.requireStage(opp, "discovered", "validate");
    const refs = input.evidenceRefs.map((r) => r.trim()).filter(Boolean);
    if (refs.length === 0) {
      throw new ValidationError("validate requires at least one evidence reference (source URL/record id)");
    }
    if (!input.demandSignal.trim()) throw new ValidationError("demandSignal is required");
    opp.evidenceRefs = refs;
    return this.touch(opp, "validated");
  }

  public price(id: string, input: {
    priceCents: number; unitCostCents: number; expectedUnitsPerMonth: number;
    competitorCount: number; deliveryComplexity: "low" | "medium" | "high";
    assumptions?: string[];
  }): ProfitOpportunity {
    const opp = this.get(id);
    this.requireStage(opp, "validated", "price");
    if (!Number.isInteger(input.priceCents) || input.priceCents < 1) {
      throw new ValidationError("priceCents must be a positive integer");
    }
    if (!Number.isInteger(input.unitCostCents) || input.unitCostCents < 0) {
      throw new ValidationError("unitCostCents must be a non-negative integer");
    }
    if (input.unitCostCents >= input.priceCents) {
      throw new ValidationError("unitCostCents must be below priceCents (negative margin rejected)");
    }
    if (!Number.isFinite(input.expectedUnitsPerMonth) || input.expectedUnitsPerMonth < 0) {
      throw new ValidationError("expectedUnitsPerMonth must be >= 0");
    }
    const monthlyRevenueCents = Math.round(input.priceCents * input.expectedUnitsPerMonth);
    const monthlyProfitCents = Math.round((input.priceCents - input.unitCostCents) * input.expectedUnitsPerMonth);
    const marginPercent = Math.round(((input.priceCents - input.unitCostCents) / input.priceCents) * 1000) / 10;
    const riskFactors: string[] = [];
    let riskScore = 20;
    if (input.competitorCount >= 10) { riskScore += 25; riskFactors.push("crowded market (>=10 competitors)"); }
    else if (input.competitorCount >= 4) { riskScore += 12; riskFactors.push("moderate competition"); }
    if (input.deliveryComplexity === "high") { riskScore += 25; riskFactors.push("high delivery complexity"); }
    else if (input.deliveryComplexity === "medium") { riskScore += 12; riskFactors.push("medium delivery complexity"); }
    if (marginPercent < 30) { riskScore += 20; riskFactors.push("thin margin (<30%)"); }
    if (input.expectedUnitsPerMonth === 0) { riskScore += 10; riskFactors.push("no demand volume assumed"); }
    opp.estimate = {
      basis: "estimate",
      assumptions: input.assumptions ?? [
        "units/month is an assumption, not observed demand",
        "unit cost excludes taxes, refunds and support time",
      ],
      expectedUnitsPerMonth: input.expectedUnitsPerMonth,
      priceCents: input.priceCents,
      unitCostCents: input.unitCostCents,
      monthlyRevenueCents,
      monthlyProfitCents,
      marginPercent,
      riskScore: Math.min(riskScore, 100),
      riskFactors,
    };
    return this.touch(opp, "priced");
  }

  /** Launch preparation only — no spend/publish/charge happens here. */
  public prepareLaunch(id: string, input: { ownerApproved: boolean; checklist: string[] }): ProfitOpportunity {
    const opp = this.get(id);
    if (!input.ownerApproved) throw approvalRequired("Profit opportunity launch preparation");
    this.requireStage(opp, "priced", "prepare launch");
    if (input.checklist.map((c) => c.trim()).filter(Boolean).length === 0) {
      throw new ValidationError("launch checklist must be non-empty");
    }
    if ((opp.estimate?.riskScore ?? 100) >= 80) {
      throw new ValidationError("risk score >= 80 blocks launch preparation; re-validate first");
    }
    return this.touch(opp, "launch_prepared");
  }

  /** Record provider-reported actuals. Synthetic/unlabelled sources rejected. */
  public measure(id: string, actuals: ProfitActuals): ProfitOpportunity {
    const opp = this.get(id);
    if (opp.stage !== "launch_prepared" && opp.stage !== "measuring") {
      throw new ValidationError(`cannot measure from stage ${opp.stage}`);
    }
    if (!actuals.source.trim() || /synthetic|fake|mock|estimate/i.test(actuals.source)) {
      throw new ValidationError("actuals.source must name a real provider source (synthetic data never counts as revenue)");
    }
    if (!Number.isInteger(actuals.revenueCents) || actuals.revenueCents < 0 ||
        !Number.isInteger(actuals.costCents) || actuals.costCents < 0 ||
        !Number.isInteger(actuals.unitsSold) || actuals.unitsSold < 0) {
      throw new ValidationError("actuals amounts must be non-negative integers");
    }
    opp.actuals.push(actuals);
    opp.verifiedRevenueCents = opp.actuals.reduce((sum, a) => sum + a.revenueCents, 0);
    return this.touch(opp, "measuring");
  }

  public learn(id: string, input: { learnings: string[] }): ProfitOpportunity {
    const opp = this.get(id);
    this.requireStage(opp, "measuring", "learn");
    const learnings = input.learnings.map((l) => l.trim()).filter(Boolean);
    if (learnings.length === 0) throw new ValidationError("learnings must be non-empty");
    opp.learnings = learnings;
    return this.touch(opp, "learned");
  }

  public reject(id: string, input: { reason: string }): ProfitOpportunity {
    const opp = this.get(id);
    if (!input.reason.trim()) throw new ValidationError("reject reason is required");
    opp.learnings = [...opp.learnings, `rejected: ${input.reason.trim()}`];
    return this.touch(opp, "rejected");
  }

  /** Estimate-vs-actual variance; null until both exist. Never fabricates. */
  public variance(id: string): { estimatedMonthlyProfitCents: number; actualProfitCents: number; varianceCents: number } | null {
    const opp = this.get(id);
    if (!opp.estimate || opp.actuals.length === 0) return null;
    const actualProfitCents = opp.actuals.reduce((s, a) => s + a.revenueCents - a.costCents, 0);
    return {
      estimatedMonthlyProfitCents: opp.estimate.monthlyProfitCents,
      actualProfitCents,
      varianceCents: actualProfitCents - opp.estimate.monthlyProfitCents,
    };
  }

  public static stageOrder(): readonly ProfitStage[] {
    return STAGE_ORDER;
  }
}
