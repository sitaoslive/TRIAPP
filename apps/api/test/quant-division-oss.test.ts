import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  QuantDivisionAccount,
  transferBetweenDivisions,
  type OwnerAuthorizationRecord,
} from "../src/modules/quant/division.js";
import type { Actor } from "../src/modules/quant/types.js";

const owner: Actor = { kind: "owner", id: "owner-1" };
const ai: Actor = { kind: "ai", id: "apex-omni" };
const system: Actor = { kind: "system", id: "scheduler" };
const T = "2026-12-20T12:00:00.000Z";

function account(divisionId = "trinity-quant"): QuantDivisionAccount {
  return new QuantDivisionAccount({
    divisionId,
    riskBudget: {
      maxTradingCapital: 10_000,
      maxOperationalExpenses: 500,
      maxVerifiedLoss: 1_000,
    },
  });
}

function auth(
  overrides: Partial<OwnerAuthorizationRecord> = {},
): OwnerAuthorizationRecord {
  return {
    id: "auth-1",
    authorizedBy: owner,
    authorizedAt: "2026-12-20T11:00:00.000Z",
    purpose: "owner-approved division transfer",
    fromDivisionId: "other-business",
    toDivisionId: "trinity-quant",
    maxAmount: 5_000,
    ...overrides,
  };
}

describe("§2 division accounting — capital is not revenue", () => {
  it("defaults to paper mode with zero revenue/profit/cash", () => {
    const report = account().report();
    expect(report.mode).toBe("paper");
    expect(report.environment).toBe("simulated");
    expect(report.verifiedBusinessRevenue).toBe(0);
    expect(report.operatingProfit).toBe(0);
    expect(report.availableBusinessCash).toBe(0);
  });

  it("deposit increases trading capital only, never revenue or profit", () => {
    const a = account();
    a.depositCapital({ amount: 2_000, actor: owner, timestamp: T });
    const report = a.report();
    expect(report.tradingCapital).toBe(2_000);
    expect(report.capitalDeposits).toBe(2_000);
    expect(report.verifiedBusinessRevenue).toBe(0);
    expect(report.operatingProfit).toBe(0);
    expect(report.availableBusinessCash).toBe(2_000);
  });

  it("capital withdrawal (owner + authorization) is not negative revenue", () => {
    const a = account();
    a.depositCapital({ amount: 2_000, actor: owner, timestamp: T });
    a.withdrawCapital({
      amount: 500,
      actor: owner,
      timestamp: T,
      authorization: auth({ fromDivisionId: "trinity-quant", toDivisionId: null }),
    });
    const report = a.report();
    expect(report.tradingCapital).toBe(1_500);
    expect(report.verifiedBusinessRevenue).toBe(0);
    expect(report.operatingProfit).toBe(0);
  });

  it("rejects withdrawal without authorization and by AI actor", () => {
    const a = account();
    a.depositCapital({ amount: 2_000, actor: owner, timestamp: T });
    expect(() =>
      a.withdrawCapital({ amount: 100, actor: owner, timestamp: T }),
    ).toThrow(/authorization/);
    expect(() =>
      a.withdrawCapital({
        amount: 100,
        actor: ai,
        timestamp: T,
        authorization: auth({ fromDivisionId: "trinity-quant", toDivisionId: null }),
      }),
    ).toThrow(/owner/);
    expect(a.report().tradingCapital).toBe(2_000);
  });
});

describe("§2 no auto-reinvestment / transfer gates", () => {
  it("rejects auto-reinvestment whoever asks, including the owner", () => {
    const a = account();
    expect(() =>
      a.requestAutoReinvestment({ amount: 100, fromDivisionId: "other-business", actor: owner }),
    ).toThrow(/auto-reinvestment/);
    expect(() =>
      a.transferIn({
        amount: 100,
        actor: owner,
        timestamp: T,
        fromDivisionId: "other-business",
        authorization: auth(),
        automatic: true,
      }),
    ).toThrow(/auto-reinvestment/);
    expect(a.report().tradingCapital).toBe(0);
  });

  it("rejects transfer in without owner authorization record", () => {
    const a = account();
    expect(() =>
      a.transferIn({
        amount: 100,
        actor: owner,
        timestamp: T,
        fromDivisionId: "other-business",
      }),
    ).toThrow(/authorization/);
  });

  it("rejects AI and system actors transferring in, even with a record", () => {
    const a = account();
    for (const actor of [ai, system]) {
      expect(() =>
        a.transferIn({
          amount: 100,
          actor,
          timestamp: T,
          fromDivisionId: "other-business",
          authorization: auth(),
        }),
      ).toThrow(/owner/);
    }
    expect(a.report().transfersIn).toBe(0);
  });

  it("rejects authorization signed by an AI actor", () => {
    const a = account();
    expect(() =>
      a.transferIn({
        amount: 100,
        actor: owner,
        timestamp: T,
        fromDivisionId: "other-business",
        authorization: auth({ authorizedBy: ai }),
      }),
    ).toThrow(/owner/);
  });

  it("rejects mismatched, expired, over-limit and replayed authorizations", () => {
    const a = account();
    const base = {
      amount: 100,
      actor: owner,
      timestamp: T,
      fromDivisionId: "other-business",
    };
    expect(() =>
      a.transferIn({ ...base, authorization: auth({ toDivisionId: "elsewhere" }) }),
    ).toThrow(/different from\/to/);
    expect(() =>
      a.transferIn({
        ...base,
        authorization: auth({ expiresAt: "2026-12-20T11:30:00.000Z" }),
      }),
    ).toThrow(/expired/);
    expect(() =>
      a.transferIn({ ...base, amount: 9_999, authorization: auth() }),
    ).toThrow(/exceeds the authorized maximum/);

    a.transferIn({ ...base, authorization: auth() });
    expect(() => a.transferIn({ ...base, authorization: auth() })).toThrow(
      /already used/,
    );
    expect(a.report().transfersIn).toBe(100);
    expect(a.report().verifiedBusinessRevenue).toBe(0);
  });

  it("authorized transfer in is capital, not revenue", () => {
    const a = account();
    a.transferIn({
      amount: 750,
      actor: owner,
      timestamp: T,
      fromDivisionId: "other-business",
      authorization: auth(),
    });
    const report = a.report();
    expect(report.tradingCapital).toBe(750);
    expect(report.transfersIn).toBe(750);
    expect(report.verifiedBusinessRevenue).toBe(0);
    expect(report.operatingProfit).toBe(0);
  });

  it("transferBetweenDivisions is blocked without authorization, atomic with it", () => {
    const source = account("other-business");
    const target = account("trinity-quant");
    source.depositCapital({ amount: 1_000, actor: owner, timestamp: T });

    expect(() =>
      transferBetweenDivisions(source, target, {
        amount: 400,
        actor: owner,
        timestamp: T,
      }),
    ).toThrow(/authorization/);
    expect(source.report().tradingCapital).toBe(1_000);
    expect(target.report().tradingCapital).toBe(0);

    transferBetweenDivisions(source, target, {
      amount: 400,
      actor: owner,
      timestamp: T,
      authorization: auth(),
    });
    expect(source.report().tradingCapital).toBe(600);
    expect(source.report().transfersOut).toBe(400);
    expect(target.report().tradingCapital).toBe(400);
    expect(target.report().verifiedBusinessRevenue).toBe(0);
  });
});

describe("§2 simulated P&L never combines with verified revenue", () => {
  it("keeps simulated gains out of revenue, profit and cash", () => {
    const a = account();
    a.depositCapital({ amount: 1_000, actor: owner, timestamp: T });
    a.recordSimulatedPnl({ amount: 5_000, actor: ai, timestamp: T });
    a.recordVerifiedRevenue({
      amount: 120,
      actor: system,
      timestamp: T,
      evidenceRef: "settled-txn-1",
    });
    a.recordOperationalExpense({
      amount: 20,
      actor: system,
      timestamp: T,
      category: "data",
    });
    const report = a.report();
    expect(report.simulatedPnl.amount).toBe(5_000);
    expect(report.simulatedPnl.includedInRevenue).toBe(false);
    expect(report.verifiedBusinessRevenue).toBe(120);
    expect(report.operatingProfit).toBe(100);
    expect(report.availableBusinessCash).toBe(1_100);
    // No combined simulated+verified total exists on the report.
    expect(Object.values(report)).not.toContain(5_120);
    expect(report.disclaimer).toMatch(/not verified business revenue/);
  });

  it("simulated profit is not distributable", () => {
    const a = account();
    a.recordSimulatedPnl({ amount: 900, actor: ai, timestamp: T });
    expect(() =>
      a.distributeOperatingProfit({
        amount: 100,
        actor: owner,
        timestamp: T,
        authorization: auth({ fromDivisionId: "trinity-quant", toDivisionId: null }),
      }),
    ).toThrow(/retained operating profit/);
  });

  it("verified revenue/loss require evidence and a non-AI actor", () => {
    const a = account();
    expect(() =>
      a.recordVerifiedRevenue({ amount: 10, actor: owner, timestamp: T, evidenceRef: " " }),
    ).toThrow(/evidenceRef/);
    expect(() =>
      a.recordVerifiedRevenue({ amount: 10, actor: ai, timestamp: T, evidenceRef: "x" }),
    ).toThrow(/AI actor/);
    expect(() =>
      a.recordVerifiedTradingLoss({ amount: 10, actor: ai, timestamp: T, evidenceRef: "x" }),
    ).toThrow(/AI actor/);
    expect(a.report().verifiedBusinessRevenue).toBe(0);
  });

  it("operating profit = verified revenue − verified losses − opex", () => {
    const a = account();
    a.depositCapital({ amount: 1_000, actor: owner, timestamp: T });
    a.recordVerifiedRevenue({ amount: 300, actor: owner, timestamp: T, evidenceRef: "e1" });
    a.recordVerifiedTradingLoss({ amount: 50, actor: owner, timestamp: T, evidenceRef: "e2" });
    a.recordOperationalExpense({ amount: 30, actor: owner, timestamp: T, category: "software" });
    const report = a.report();
    expect(report.operatingProfit).toBe(220);
    expect(report.availableBusinessCash).toBe(1_220);
    expect(report.riskBudget.verifiedLossBudgetBreached).toBe(false);
  });
});

describe("§2 risk budget, opex and fail-closed validation", () => {
  it("enforces independent capital and opex budgets", () => {
    const a = account();
    expect(() =>
      a.depositCapital({ amount: 10_001, actor: owner, timestamp: T }),
    ).toThrow(/risk budget/);
    expect(() =>
      a.recordOperationalExpense({
        amount: 501,
        actor: owner,
        timestamp: T,
        category: "infrastructure",
      }),
    ).toThrow(/risk budget/);
    a.recordOperationalExpense({
      amount: 125,
      actor: owner,
      timestamp: T,
      category: "infrastructure",
    });
    expect(a.report().riskBudget.remainingOperationalExpenseBudget).toBe(375);
  });

  it("only the owner can change the risk budget", () => {
    const a = account();
    const budget = { maxTradingCapital: 1, maxOperationalExpenses: 1, maxVerifiedLoss: 1 };
    expect(() => a.setRiskBudget(budget, ai)).toThrow(/owner/);
    a.setRiskBudget(budget, owner);
    expect(a.report().riskBudget.maxTradingCapital).toBe(1);
  });

  it("rejects invalid amounts (NaN, Infinity, zero, negative) everywhere", () => {
    const a = account();
    for (const amount of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5]) {
      expect(() => a.depositCapital({ amount, actor: owner, timestamp: T })).toThrow();
      expect(() =>
        a.recordOperationalExpense({ amount, actor: owner, timestamp: T, category: "other" }),
      ).toThrow();
      expect(() =>
        a.recordVerifiedRevenue({ amount, actor: owner, timestamp: T, evidenceRef: "e" }),
      ).toThrow();
    }
    expect(() =>
      a.recordSimulatedPnl({ amount: Number.NaN, actor: ai, timestamp: T }),
    ).toThrow(/finite/);
    expect(a.report().entryCount).toBe(0);
  });

  it("rejects invalid risk budgets and timestamps", () => {
    expect(
      () =>
        new QuantDivisionAccount({
          riskBudget: { maxTradingCapital: -1, maxOperationalExpenses: 0, maxVerifiedLoss: 0 },
        }),
    ).toThrow(/>= 0/);
    const a = account();
    expect(() =>
      a.depositCapital({ amount: 10, actor: owner, timestamp: "not-a-date" }),
    ).toThrow(/timestamp/);
  });
});

describe("§3 OSS evaluation + SBOM documents", () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const evaluationPath = join(repoRoot, "docs/operations/QUANT_OSS_EVALUATION.md");
  const sbomPath = join(repoRoot, "docs/operations/QUANT_SBOM.md");

  it("evaluation doc exists and covers all 12 repos with verdicts", () => {
    expect(existsSync(evaluationPath)).toBe(true);
    const doc = readFileSync(evaluationPath, "utf8");
    const repos = [
      "QuantConnect/Lean",
      "freqtrade/freqtrade",
      "AI4Finance-Foundation/FinRL",
      "microsoft/qlib",
      "polakowo/vectorbt",
      "mementum/backtrader",
      "ccxt/ccxt",
      "alpacahq/alpaca-py",
      "robertmartin8/PyPortfolioOpt",
      "ranaroussi/quantstats",
      "hummingbot/hummingbot",
      "OpenBB-finance/OpenBB",
    ];
    for (const repo of repos) expect(doc).toContain(repo);
    for (const field of [
      "Maintenance:",
      "License/commercial:",
      "Dependency/security:",
      "Runtime compat:",
      "Broker compat:",
      "Infra:",
      "Execution:",
      "Backtesting",
      "Operational complexity:",
      "Verdict:",
      "UNVERIFIED",
      "Minimum suitable combination",
    ]) {
      expect(doc).toContain(field);
    }
    expect(doc).toMatch(/https:\/\//);
  });

  it("SBOM exists, lists pinned deps and marks OSS not installed", () => {
    expect(existsSync(sbomPath)).toBe(true);
    const sbom = readFileSync(sbomPath, "utf8");
    for (const needle of [
      "`pg`",
      "`zod`",
      "`typescript`",
      "`vitest`",
      "not installed — evaluation only",
      "License notices",
      "Update procedure",
      "ccxt/ccxt",
    ]) {
      expect(sbom).toContain(needle);
    }
  });
});
