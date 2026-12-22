import { useMemo } from "react";

import { useTri } from "../TriProvider";
import type { Mission, StudioProject } from "./model";
import { samples } from "./samples";

/**
 * The one place Studio and mission screens get their records from. Today no confirmed server route supplies them
 * (tickets BT-02, BT-03, BT-04), so a connected build reports "not available" and only the demonstration has
 * content. When the contract arrives, replace the unavailable branch with calls through api.ts.
 */
export function useStudio(): { available: boolean; projects: StudioProject[]; missions: Mission[] } {
  const { demo, language } = useTri();
  return useMemo(() => (demo ? { available: true, ...samples(language) } : { available: false, projects: [], missions: [] }), [demo, language]);
}
