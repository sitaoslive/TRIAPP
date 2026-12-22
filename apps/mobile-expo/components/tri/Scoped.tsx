import type { ReactElement } from "react";

import { useTri } from "@/lib/tri/TriProvider";

import { Screen } from "./Screen";
import { WorkspaceGate } from "./WorkspaceGate";

/** A screen whose content belongs to one workspace: until the server authorises one, it says why instead. */
export function Scoped({ tab, title, children }: {
  tab?: boolean; title?: string; children: (workspaceId: string, workspaceName: string) => ReactElement;
}) {
  const { workspace } = useTri();
  if (workspace) return children(workspace.workspace.id, workspace.workspace.name);
  return (
    <Screen tab={tab} title={title}>
      <WorkspaceGate>{() => null}</WorkspaceGate>
    </Screen>
  );
}
