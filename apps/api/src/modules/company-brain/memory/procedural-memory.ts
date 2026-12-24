export interface Procedure { id: string; business: string; steps: string[]; version: number }
/** Versioned how-to procedures; only the highest version is current. */
export class CompanyBrainProceduralMemory {
  private procs = new Map<string, Procedure>();
  put(p: Procedure): void { const k = `${p.business}:${p.id}`; const prev = this.procs.get(k);
    if (!prev || p.version > prev.version) this.procs.set(k, p); }
  get(business: string, id: string): Procedure | undefined { return this.procs.get(`${business}:${id}`); }
}
