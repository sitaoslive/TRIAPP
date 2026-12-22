import { router } from "expo-router";
import { View } from "react-native";

import { EmptyLine, Fact, Group, Loadable, Meter, Records, Row, Scoped, Screen, Section, T, type Tone } from "@/components/tri";
import { departmentCoverage, type DepartmentState } from "@/lib/tri/departments";
import { humanize, UNKNOWN } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const STATE: Record<DepartmentState, { label: string; tone: Tone }> = {
  complete: { label: "Everything the server can show is here", tone: "good" },
  partial: { label: "Partly shown", tone: "accent" },
  not_started: { label: "Not shown yet", tone: "warn" },
  write_only: { label: "Server cannot be read yet", tone: "neutral" },
};

const coverage = departmentCoverage();

function Departments({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const taste = useResource(`creative-taste:${workspaceId}`, (signal) => api.creativeTaste(workspaceId, { signal }));
  const teams = useResource("teams", (signal) => api.teams({ signal }));
  const campaigns = useResource(`marketing-campaigns:${workspaceId}`, (signal) => api.marketingCampaigns(workspaceId, { signal }));
  const brands = useResource(`marketing-brands:${workspaceId}`, (signal) => api.marketingBrands(workspaceId, { signal }));
  const shorts = useResource(`youtube-shorts:${workspaceId}`, (signal) => api.youtubeShorts(workspaceId, { signal }));

  return (
    <Screen refreshing={taste.refreshing} onRefresh={() => { taste.refresh(); teams.refresh(); campaigns.refresh(); brands.refresh(); shorts.refresh(); }}>
      <T variant="display" accessibilityRole="header">Departments</T>
      <T variant="caption" className="mt-inline">
        Each department against the TRIAPP server's own route list: what the server can show, and how much of it this app shows. Counted from the server contract, not estimated.
      </T>

      {coverage.map((d) => (
        <Section key={d.id} title={d.name}>
          <Group>
            <Row
              title={tr("{total} server routes, {used} used by this app", { total: d.total, used: d.used })}
              status={STATE[d.state].label} tone={STATE[d.state].tone}
              onPress={() => router.push(d.route as never)}
            />
            <Meter name={tr("Readable routes shown")} done={d.shown} of={d.readable} last />
          </Group>
          {d.note ? <T variant="caption" className="mt-stack">{d.note}</T> : null}
          {d.missing.length > 0 ? (
            <T variant="caption" className="mt-inline" selectable>{tr("Readable, not shown yet: {list}", { list: d.missing.map((p) => p.replace("/v1/", "")).join(", ") })}</T>
          ) : null}
        </Section>
      ))}

      <Section title="Brand taste" note="What the server has learned from creative work you approved or rejected.">
        <Loadable resource={taste} rows={2}>
          {({ profile }) => (
            <View>
              <View className="flex-row gap-inset">
                <Fact label="Approved" value={String(profile.approvedCount)} source="Observed" />
                <Fact label="Rejected" value={String(profile.rejectedCount)} source="Observed" />
              </View>
              <View className="mt-inset flex-row gap-inset">
                <Fact label="Average approved score" value={profile.avgApprovedScore === null ? UNKNOWN : profile.avgApprovedScore.toFixed(1)} source="Observed" />
                <Fact label="Average rejected score" value={profile.avgRejectedScore === null ? UNKNOWN : profile.avgRejectedScore.toFixed(1)} source="Observed" />
              </View>
              <T variant="caption" className="mt-stack">
                {profile.hillClimbingReady ? "There are enough decisions for the server to start improving creative work from them." : "There are not enough decisions yet for the server to improve creative work from them."}
              </T>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Specialist teams" note="The teams the server defines, with how many specialists each has.">
        <Loadable resource={teams} rows={3}>
          {({ teams: byTeam }) => {
            const list = Object.entries(byTeam);
            return list.length === 0 ? <EmptyLine text="The server lists no team." /> : (
              <Group>
                {list.map(([team, members], index) => (
                  <Row key={team} title={humanize(team)} detail={members.map(humanize).join(", ")} value={String(members.length)} last={index === list.length - 1} />
                ))}
              </Group>
            );
          }}
        </Loadable>
      </Section>

      <Section title="Campaigns" note="Marketing and creative campaigns read back from the server.">
        <Loadable resource={campaigns} rows={2}>
          {({ revenueCampaigns, creativeCampaigns }) => (
            <>
              <Records records={revenueCampaigns} empty="No marketing campaign is recorded yet." />
              {creativeCampaigns.length > 0 ? <Records records={creativeCampaigns} empty="" /> : null}
            </>
          )}
        </Loadable>
      </Section>

      <Section title="Brands">
        <Loadable resource={brands} rows={2}>
          {({ brands: list }) => <Records records={list} empty="No brand profile is recorded yet." />}
        </Loadable>
      </Section>

      <Section title="Shorts" note="Scheduled Shorts. Channel results stay blocked until YouTube OAuth is commissioned (BT-09).">
        <Loadable resource={shorts} rows={2}>
          {({ shorts: list, honesty }) => (
            <>
              <Records records={list} empty="No Short is scheduled yet." />
              <T variant="caption" className="mt-stack">{honesty}</T>
            </>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function DepartmentsScreen() {
  return <Scoped>{(workspaceId) => <Departments workspaceId={workspaceId} />}</Scoped>;
}
