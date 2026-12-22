import { tr } from "@/lib/tri/i18n";
import { useState } from "react";
import { View } from "react-native";

import { DetailSheet, EmptyLine, ErrorBlock, ListRow, Loadable, Pill, Row, Scoped, Screen, Skeleton, StaleNote, T } from "@/components/tri";
import { humanize, money } from "@/lib/tri/format";
import type { TAgent } from "@/lib/tri/schemas";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Agents({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const agents = useResource("agents", (signal) => api.agents({ signal }));
  const readiness = useResource(`agent-readiness:${workspaceId}`, (signal) => api.agentReadiness(workspaceId, { signal }));
  const [open, setOpen] = useState<TAgent | null>(null);
  const items = agents.data?.agents ?? [];
  const blocked = new Map((readiness.data?.readiness.agents ?? []).map((a) => [a.agentId, a.blockedTools.length]));

  return (
    <>
      <Screen
        refreshing={agents.refreshing} onRefresh={() => { agents.refresh(); readiness.refresh(); }}
        list={{
          data: items,
          keyExtractor: (a) => a.agentId,
          empty: agents.data ? <EmptyLine text="The server has no agent registered." /> : agents.error ? <ErrorBlock resource={agents} /> : <Skeleton rows={5} />,
          renderItem: (a, index) => (
            <ListRow index={index} count={items.length}>
              <Row
                title={a.name} detail={a.mission}
                status={blocked.get(a.agentId) ? tr("{n} tools blocked", { n: String(blocked.get(a.agentId)) }) : undefined} tone="warn"
                last={index === items.length - 1} onPress={() => setOpen(a)}
              />
            </ListRow>
          ),
        }}
      >
        <View className="mb-inset">
          <Loadable resource={readiness} rows={1}>
            {({ readiness: r }) => (
              <View>
                <Pill text={humanize(r.status)} />
                <T variant="display" className="mt-stack">{agents.data ? `${agents.data.totalRegistered} agents` : "Agents"}</T>
                <T variant="caption" className="mt-inline">{r.registeredTools.length} tools are registered on this server. An agent can only use the tools on its own list.</T>
              </View>
            )}
          </Loadable>
          <View className="mt-item"><StaleNote resource={agents} /></View>
        </View>
      </Screen>
      <DetailSheet
        title={open?.name ?? ""}
        record={open ? {
          mission: open.mission, responsibility: open.responsibility ?? null, autonomyLevel: open.maxAutonomyLevel,
          costLimitPerRun: money(open.maxCostCentsPerRun), turnLimit: open.maxTurns ?? null, tools: open.toolAllowlist ?? [],
        } : null}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

export default function AgentsScreen() {
  return <Scoped>{(workspaceId) => <Agents workspaceId={workspaceId} />}</Scoped>;
}
