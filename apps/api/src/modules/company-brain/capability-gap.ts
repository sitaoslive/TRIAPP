export type GapStage = 'evaluate-safety' | 'evaluate-external' | 'isolated-test' | 'register' | 'resume-mission' | 'escalate-jarvis';
export interface GapAssessment {
  capability: string; safeToImplement?: boolean; licenseOk?: boolean;
  externalOptionOk?: boolean; isolatedTestPassed?: boolean; registered?: boolean;
}
/**
 * Capability-gap protocol: determine safe implementation, evaluate external
 * repositories/integrations, test in isolation, register the verified
 * capability, resume the original mission. Only when those options fail
 * should JARVIS request owner intervention.
 */
export function CompanyBrainNextGapStage(a: GapAssessment): GapStage {
  if (a.registered) return 'resume-mission';
  if (a.safeToImplement === undefined) return 'evaluate-safety';
  if (!a.safeToImplement && a.externalOptionOk === undefined) return 'evaluate-external';
  if (a.licenseOk === false && !a.externalOptionOk) return 'escalate-jarvis';
  if (a.isolatedTestPassed === undefined) return 'isolated-test';
  if (!a.isolatedTestPassed) return 'escalate-jarvis';
  return 'register';
}
export const CompanyBrainShouldEscalateToOwner = (a: GapAssessment): boolean => CompanyBrainNextGapStage(a) === 'escalate-jarvis';
