/** Alias -> canonical entity, scoped per business so Atomé/LEX names never resolve into Trinity. */
export class CompanyBrainEntityResolver {
  private aliases = new Map<string, string>();
  register(business: string, alias: string, canonical: string): void {
    this.aliases.set(`${business}:${alias.toLowerCase()}`, canonical);
  }
  resolve(business: string, name: string): string | undefined {
    return this.aliases.get(`${business}:${name.toLowerCase()}`);
  }
}
