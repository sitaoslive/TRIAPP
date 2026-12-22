import { useMemo } from "react";

import { useTri } from "../TriProvider";
import type { Mission, StudioProject } from "./model";
import { samples } from "./samples";

/**
 * Demo sample records for the Studio and mission screens. A connected build reports "not available" here and
 * reads the real server routes through api.ts instead (missions, studio projects/assets/evaluations).
 */
export function useStudio(): { available: boolean; projects: StudioProject[]; missions: Mission[] } {
  const { demo, language } = useTri();
  return useMemo(() => (demo ? { available: true, ...samples(language) } : { available: false, projects: [], missions: [] }), [demo, language]);
}
