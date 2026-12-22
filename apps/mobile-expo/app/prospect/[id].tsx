import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";

import { DataSheet, EmptyLine, Group, Loadable, Pill, Readout, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Prospect({ workspaceId, prospectId }: { workspaceId: string; prospectId: string }) {
  const { api } = useTri();
  const detail = useResource(`prospect:${workspaceId}:${prospectId}`, (signal) => api.prospectDetail(workspaceId, prospectId, { signal }));

  return (
    <Screen refreshing={detail.refreshing} onRefresh={detail.refresh}>
      <Loadable resource={detail} rows={6}>
        {({ detail: d }) => {
          const p = d.prospect;
          const e = d.communicationEligibility;
          return (
            <View>
              <Pill text={p.suppressed ? "Do not contact" : e.eligible ? "May be contacted, with your approval" : "May not be contacted yet"} tone={p.suppressed ? "bad" : e.eligible ? "accent" : "warn"} />
              <T variant="display" className="mt-stack" accessibilityRole="header">{p.businessName}</T>
              <T variant="caption" className="mt-inline">{`${p.canonicalDomain} · ${d.marketProfile.marketName} · ${humanize(p.marketCategory)}`}</T>
              <T variant="caption" className="mt-inline">{tr("Stage: {stage}", { stage: humanize(p.stage) })}</T>
              <View className="mt-group flex-row gap-stack">
                <Readout label="Tier" value={p.qualificationTier} lit={p.qualificationTier === "A"} />
                <Readout label="Score" value={String(Math.round(p.qualificationScore))} />
              </View>

              <Section title="What the server suggests next" note="A suggestion. Nothing is sent or spent without your approval.">
                <Group><Row title={d.nextRecommendedAction} last /></Group>
              </Section>

              <Section title="Contact rules">
                <Group>
                  <Row title="Law that applies" detail={e.regulatoryFramework} />
                  <Row title="Contact channel on record" value={p.contactChannel ? humanize(p.contactChannel) : null} />
                  <Row title="Allowed channels in this market" detail={d.marketProfile.permittedContactChannels.map(humanize).join(", ") || tr("None")} last={e.reasons.length === 0} />
                  {e.reasons.map((reason, index) => <Row key={reason} title={reason} status="Blocks contact" tone="warn" last={index === e.reasons.length - 1} />)}
                </Group>
              </Section>

              <Section title="How the score was reached" note={tr("Where this prospect came from: {source}", { source: p.sourceProvenance })}>
                {Object.keys(p.scoreBreakdown).length === 0 ? <EmptyLine text="The server kept no breakdown for this score." /> : <DataSheet data={p.scoreBreakdown} />}
              </Section>

              <Section title="Previews made for this prospect">
                {d.previews.length === 0 ? <EmptyLine text="No preview has been made, so nothing has been spent on this prospect." /> : (
                  <Group>
                    {d.previews.map((preview, index) => (
                      <Row
                        key={preview.id} title={humanize(preview.previewType)} detail={tr("Made {when} · quality score {score}", { when: dateTime(preview.createdAt), score: Math.round(preview.sentinelScore) })}
                        value={money(preview.estimatedCostCents)} status={preview.sentinelCertified ? "Certified by SENTINEL" : "Not certified"} tone={preview.sentinelCertified ? "good" : "warn"} last={index === d.previews.length - 1}
                      />
                    ))}
                  </Group>
                )}
              </Section>
              <T variant="caption" className="mt-group">{tr("First recorded {a} · last changed {b}", { a: dateTime(p.createdAt), b: dateTime(p.updatedAt) })}</T>
            </View>
          );
        }}
      </Loadable>
    </Screen>
  );
}

export default function ProspectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Scoped>{(workspaceId) => <Prospect workspaceId={workspaceId} prospectId={String(id)} />}</Scoped>;
}
