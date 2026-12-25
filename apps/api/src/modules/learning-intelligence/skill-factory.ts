/**
 * Skill Factory: when an agent successfully performs a complex task
 * repeatedly, evaluate whether it becomes a reusable skill. Registry,
 * discovery, evaluation and versioning across commercial / creative /
 * growth / engineering / operations categories.
 */
export const SKILL_CATEGORIES = {
  commercial: ['market-validation', 'offer-creation', 'funnel-optimization', 'pricing-research'],
  creative: ['cinematic-video', 'premium-art-direction', 'product-photography', 'short-form-editing'],
  growth: ['hook-generation', 'audience-research', 'seo-content', 'campaign-analysis'],
  engineering: ['website-generation', 'api-integration', 'regression-testing', 'deployment-recovery'],
  operations: ['customer-onboarding', 'payment-reconciliation', 'support-resolution', 'incident-management'],
} as const;
export type SkillCategory = keyof typeof SKILL_CATEGORIES;

export interface TaskPerformance {
  taskSignature: string;
  agentId: string;
  attempts: number;
  successes: number;
  /** Distinct steps/tools involved; complex = >= 4. */
  complexitySteps: number;
  avgCostCents: number;
  /** Variance of outcome quality 0-1; reusable skills need stable outcomes. */
  qualityVariance: number;
  category: SkillCategory;
  subcategory: string;
}

export interface SkillCandidate {
  taskSignature: string;
  category: SkillCategory;
  subcategory: string;
  score: number;
  reasons: string[];
}

/** Evaluate repeated complex success as a reusable-skill candidate. */
export function SkillFactoryEvaluate(t: TaskPerformance): SkillCandidate {
  const reasons: string[] = [];
  const successRate = t.attempts ? t.successes / t.attempts : 0;
  if (t.attempts < 5) reasons.push('not repeated enough (<5 attempts)');
  if (successRate < 0.8) reasons.push('success rate below 80%');
  if (t.complexitySteps < 4) reasons.push('not complex enough to justify a skill (<4 steps)');
  if (t.qualityVariance > 0.25) reasons.push('outcome quality too unstable');
  if (!(SKILL_CATEGORIES[t.category] as readonly string[]).includes(t.subcategory)) {
    reasons.push(`subcategory ${t.subcategory} not in ${t.category} taxonomy`);
  }
  const score = Math.round(
    successRate * 40 + Math.min(t.attempts, 20) * 1.5 + Math.min(t.complexitySteps, 10) * 2 + (1 - t.qualityVariance) * 10,
  );
  return { taskSignature: t.taskSignature, category: t.category, subcategory: t.subcategory, score, reasons };
}

export interface RegisteredSkill {
  id: string;
  category: SkillCategory;
  subcategory: string;
  version: string;
  status: 'candidate' | 'evaluated' | 'active' | 'deprecated';
  evaluationScore?: number;
  producer: string;
  verifier?: string;
}

export class SkillFactoryRegistry {
  private skills = new Map<string, RegisteredSkill>();

  register(skill: RegisteredSkill): { ok: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (this.skills.has(skill.id)) reasons.push('duplicate skill id');
    if (!(SKILL_CATEGORIES[skill.category] as readonly string[]).includes(skill.subcategory)) reasons.push('unknown subcategory');
    if (!/^\d+\.\d+\.\d+$/.test(skill.version)) reasons.push('version must be semver');
    if (skill.status === 'active' && (skill.evaluationScore === undefined || skill.evaluationScore < 70)) {
      reasons.push('active skill requires evaluation score >= 70');
    }
    if (skill.status === 'active' && skill.verifier === skill.producer) reasons.push('producer cannot verify own skill');
    if (reasons.length) return { ok: false, reasons };
    this.skills.set(skill.id, skill);
    return { ok: true, reasons: [] };
  }

  /** Discovery: active skills in a category, best evaluated first. */
  discover(category: SkillCategory, subcategory?: string): RegisteredSkill[] {
    return [...this.skills.values()]
      .filter((s) => s.status === 'active' && s.category === category && (!subcategory || s.subcategory === subcategory))
      .sort((a, b) => (b.evaluationScore ?? 0) - (a.evaluationScore ?? 0));
  }

  /** Versioning: breaking change = major, new capability = minor, fix = patch. */
  nextVersion(id: string, change: 'breaking' | 'capability' | 'fix'): string | undefined {
    const s = this.skills.get(id);
    if (!s) return undefined;
    const [maj, min, pat] = s.version.split('.').map(Number) as [number, number, number];
    const version = change === 'breaking' ? `${maj + 1}.0.0` : change === 'capability' ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;
    this.skills.set(id, { ...s, version });
    return version;
  }

  deprecate(id: string): boolean {
    const s = this.skills.get(id);
    if (!s) return false;
    this.skills.set(id, { ...s, status: 'deprecated' });
    return true;
  }
}
