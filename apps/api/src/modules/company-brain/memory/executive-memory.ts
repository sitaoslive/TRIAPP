export interface ExecutiveDecision { id: string; business: string; decision: string; rationale: string; decidedAt: number; supersedes?: string }
/** Owner/executive decisions with supersession chain; latest wins. */
export class CompanyBrainExecutiveMemory {
  private decisions: ExecutiveDecision[] = [];
  record(d: ExecutiveDecision): void { this.decisions.push(d); }
  current(business: string): ExecutiveDecision[] {
    const superseded = new Set(this.decisions.map((d) => d.supersedes).filter(Boolean));
    return this.decisions.filter((d) => d.business === business && !superseded.has(d.id));
  }
}
