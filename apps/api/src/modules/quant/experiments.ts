import { QuantError, fingerprint } from "./types.js";

/**
 * Experiment registry: every run records dataset fingerprint, code/strategy
 * version, params, seed and assumptions. Certified records are immutable
 * (deep-frozen; mutation attempts throw in strict mode / are rejected here).
 * Champion/challenger: a challenger only replaces the champion when it beats
 * it out-of-sample by a configured margin — never on in-sample fit alone.
 */

export interface ExperimentRecord {
  id: string;
  strategyId: string;
  strategyVersion: string;
  codeVersion: string;
  datasetFingerprint: string;
  datasetDescription: string;
  params: Record<string, number>;
  seed: number;
  assumptions: string[];
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  totalReturn: number;
  maxDrawdown: number;
  createdAt: string;
  certified: boolean;
  certifiedBy?: string;
}

export function datasetFingerprint(rows: readonly string[]): string {
  return fingerprint(rows.join("\n"));
}

export class ExperimentRegistry {
  private readonly records = new Map<string, ExperimentRecord>();
  private championId: string | undefined;
  private sequence = 0;

  public register(input: Omit<ExperimentRecord, "id" | "certified" | "certifiedBy">): ExperimentRecord {
    if (!input.strategyId.trim() || !input.datasetFingerprint.trim() || !input.codeVersion.trim()) {
      throw new QuantError("EXPERIMENT_INPUT", "strategyId, datasetFingerprint and codeVersion required");
    }
    this.sequence += 1;
    const record: ExperimentRecord = { ...input, id: `exp_${this.sequence}`, certified: false };
    this.records.set(record.id, record);
    return record;
  }

  /** Certify: record becomes immutable. Only owner/system certification path. */
  public certify(id: string, certifiedBy: string): ExperimentRecord {
    const record = this.get(id);
    if (record.certified) throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} already certified`);
    const certified: ExperimentRecord = { ...record, certified: true, certifiedBy };
    Object.freeze(certified.params);
    Object.freeze(certified.assumptions);
    Object.freeze(certified);
    this.records.set(id, certified);
    return certified;
  }

  public update(id: string, patch: Partial<ExperimentRecord>): ExperimentRecord {
    const record = this.get(id);
    if (record.certified) throw new QuantError("EXPERIMENT_IMMUTABLE", `${id} is certified and immutable`);
    const updated = { ...record, ...patch, id: record.id, certified: false };
    this.records.set(id, updated);
    return updated;
  }

  public get(id: string): ExperimentRecord {
    const record = this.records.get(id);
    if (!record) throw new QuantError("EXPERIMENT_NOT_FOUND", id);
    return record;
  }

  public list(): ExperimentRecord[] {
    return [...this.records.values()];
  }

  public setChampion(id: string): ExperimentRecord {
    const record = this.get(id);
    if (!record.certified) throw new QuantError("CHAMPION_NOT_CERTIFIED", "champion must be certified");
    this.championId = id;
    return record;
  }

  public champion(): ExperimentRecord | undefined {
    return this.championId ? this.records.get(this.championId) : undefined;
  }

  /**
   * Promote challenger only if certified and OOS Sharpe beats champion by
   * `margin`, with no worse max drawdown beyond `maxDdTolerance`.
   */
  public evaluateChallenger(
    challengerId: string,
    margin = 0.1,
    maxDdTolerance = 0.02,
  ): { promoted: boolean; reason: string } {
    const challenger = this.get(challengerId);
    if (!challenger.certified) return { promoted: false, reason: "challenger not certified" };
    const champ = this.champion();
    if (!champ) {
      this.championId = challengerId;
      return { promoted: true, reason: "no incumbent champion" };
    }
    if (challenger.outOfSampleSharpe < champ.outOfSampleSharpe + margin) {
      return { promoted: false, reason: `OOS Sharpe ${challenger.outOfSampleSharpe} does not beat champion ${champ.outOfSampleSharpe} by ${margin}` };
    }
    if (challenger.maxDrawdown < champ.maxDrawdown - maxDdTolerance) {
      return { promoted: false, reason: "challenger drawdown materially worse than champion" };
    }
    this.championId = challengerId;
    return { promoted: true, reason: "challenger beats champion out-of-sample" };
  }
}
