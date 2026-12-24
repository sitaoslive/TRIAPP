export interface Outcome { missionId: string; business: string; success: boolean; costCents: number; quality?: number; at: number }
export class CompanyBrainOutcomeRecorder {
  private outcomes: Outcome[] = [];
  record(o: Outcome): void { this.outcomes.push(o); }
  successRate(business: string): number | undefined {
    const xs = this.outcomes.filter((o) => o.business === business);
    return xs.length ? xs.filter((o) => o.success).length / xs.length : undefined;
  }
  all(): Outcome[] { return [...this.outcomes]; }
}
