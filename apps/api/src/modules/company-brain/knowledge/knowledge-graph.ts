export interface GraphEdge { from: string; to: string; relation: string; business: string }
/** Business-scoped graph; traversal never crosses business boundary. */
export class CompanyBrainKnowledgeGraph {
  private edges: GraphEdge[] = [];
  add(edge: GraphEdge): void { this.edges.push(edge); }
  neighbors(business: string, node: string): GraphEdge[] {
    return this.edges.filter((e) => e.business === business && (e.from === node || e.to === node));
  }
}
