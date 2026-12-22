import type { ReactNode } from "react";
import { View } from "react-native";

import { describeError } from "@/lib/tri/errors";
import { useTri } from "@/lib/tri/TriProvider";

import { ActionButton } from "./Buttons";
import { Skeleton } from "./Loadable";
import { Pill } from "./Pill";
import { T } from "./T";

/** Everything below needs a workspace the server has authorised; until there is one, say why. */
export function WorkspaceGate({ children }: { children: (workspaceId: string, workspaceName: string) => ReactNode }) {
  const { workspace, workspaces, workspacesError, reloadWorkspaces } = useTri();
  if (workspace) return <>{children(workspace.workspace.id, workspace.workspace.name)}</>;
  if (workspacesError) {
    const { title, next } = describeError(workspacesError);
    return (
      <View className="mt-group rounded-card border-hairline border-border px-inset py-inset">
        <Pill text={workspacesError.kind === "offline" ? "Offline" : "Failed"} tone="bad" />
        <T variant="label" className="mt-stack">{title}</T>
        <T variant="caption" className="mt-inline">{next}</T>
        <ActionButton label="Try again" kind="quiet" onPress={reloadWorkspaces} className="mt-item" />
      </View>
    );
  }
  if (workspaces && workspaces.length === 0) {
    return (
      <View className="mt-group rounded-card border-hairline border-border px-inset py-inset">
        <Pill text="No workspace" tone="neutral" />
        <T variant="label" className="mt-stack">The server lists no workspace for this account</T>
        <T variant="caption" className="mt-inline">Workspaces are created on the TRI server. Once one is authorised for you, it appears here.</T>
        <ActionButton label="Check again" kind="quiet" onPress={reloadWorkspaces} className="mt-item" />
      </View>
    );
  }
  return <View className="mt-group"><Skeleton rows={4} /></View>;
}
