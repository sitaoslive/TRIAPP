import { View } from "react-native";

import { EmptyLine, Group, Loadable, Pill, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const BLOCKED_STATES = ["awaiting_license_review", "rejected"];

function VentureRules({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const licences = useResource(`licenseDecisions:${workspaceId}`, (signal) => api.licenseDecisions(workspaceId, { signal }));
  const commissioning = useResource(`commissioning:${workspaceId}`, (signal) => api.commissioning(workspaceId, { signal }));
  const services = useResource(`ventureServices:${workspaceId}`, (signal) => api.ventureServices(workspaceId, { signal }));
  const schedules = useResource(`ventureSchedules:${workspaceId}`, (signal) => api.ventureSchedules(workspaceId, { signal }));
  const upstreams = useResource(`ventureUpstreams:${workspaceId}`, (signal) => api.ventureUpstreams(workspaceId, { signal }));
  const all = [licences, commissioning, services, schedules, upstreams];

  return (
    <Screen refreshing={licences.refreshing} onRefresh={() => all.forEach((r) => r.refresh())}>
      <T variant="display" accessibilityRole="header">What ventures may use, sell and switch on</T>

      <Section title="Licence decisions">
        <Loadable resource={licences} rows={4}>
          {(l) => (
            <View>
              <T variant="quote" className="mb-stack">“{l.ownerSignOff}”</T>
              <T variant="caption" className="mb-item">{l.honesty}</T>
              <View className="gap-item">
                {l.upstreams.map((u) => (
                  <Group key={u.id}>
                    <Row title={u.name} detail={u.license} status={humanize(u.effectiveState)} tone={BLOCKED_STATES.includes(u.effectiveState) ? "warn" : "good"} />
                    {u.signedDecision ? (
                      <Row
                        title={tr("Signed by {who} on {date}", { who: u.signedDecision.approver, date: u.signedDecision.decidedAt })} detail={u.signedDecision.rationale}
                        status={u.signedDecision.counselReviewed ? "Reviewed by a lawyer" : "Not reviewed by a lawyer"} tone={u.signedDecision.counselReviewed ? "good" : "warn"}
                        value={u.signedDecision.reviewBy ? tr("Review by {date}", { date: u.signedDecision.reviewBy }) : undefined}
                      />
                    ) : <Row title="No decision signed" detail={tr("Recommended: {decision}", { decision: humanize(u.recommendedDecision) })} />}
                    {u.obligations.map((text) => <Row key={text} title={text} status="Obligation" tone="neutral" />)}
                    <Row title="Paid option" detail={u.commercialOption} last />
                  </Group>
                ))}
              </View>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Outside services switched on" note="Whether credentials are present. The server never returns the credentials themselves.">
        <Loadable resource={commissioning} rows={3}>
          {(c) => (
            <View>
              <Pill text={c.anyReady ? "At least one service is ready" : "No service is ready"} tone={c.anyReady ? "warn" : "neutral"} className="mb-item" />
              <View className="gap-item">
                {c.providers.map((p) => (
                  <Group key={p.provider}>
                    <Row title={p.provider.toUpperCase()} detail={humanize(p.authMode)} status={p.ready ? "Ready" : p.configured ? "Configured, not ready" : "Not configured"} tone={p.ready ? "warn" : "neutral"} />
                    <Row title="Sending to outside contacts" status={p.outboundEnabled ? "On" : "Off"} tone={p.outboundEnabled ? "bad" : "neutral"} last={p.blockers.length === 0} />
                    {p.blockers.map((text, index) => <Row key={text} title={text} status="Blocks it" tone="neutral" last={index === p.blockers.length - 1} />)}
                  </Group>
                ))}
              </View>
              <T variant="caption" className="mt-item">{c.honesty}</T>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Services on offer">
        <Loadable resource={services} rows={3}>
          {(s) => (
            <View>
              <T variant="caption" className="mb-item">{s.honesty}</T>
              {s.services.length === 0 ? <EmptyLine text="The server lists no service." /> : (
                <Group>
                  {s.services.map((service, index) => (
                    <Row
                      key={service.id} title={service.name} detail={`${humanize(service.category)} · ${humanize(service.deliveryModel)} · ${service.description}`}
                      value={`${money(service.priceRangeMinor.min, service.priceRangeMinor.currency)} – ${money(service.priceRangeMinor.max, service.priceRangeMinor.currency)}`}
                      status={service.licenseGateRequired ? "Proposed price · needs a licence decision" : "Proposed price"} tone={service.licenseGateRequired ? "warn" : "neutral"} last={index === s.services.length - 1}
                    />
                  ))}
                </Group>
              )}
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Standing reports">
        <Loadable resource={schedules} rows={3}>
          {(s) => (
            <View>
              <T variant="caption" className="mb-item">{s.honesty}</T>
              <Group>
                {s.schedules.map((schedule, index) => {
                  const acts = schedule.autoExternalCampaign || schedule.autoBusinessCreation || !schedule.requiresOwnerApprovalForExternalAction;
                  return (
                    <Row
                      key={schedule.id} title={schedule.title} detail={schedule.description} value={humanize(schedule.cadence)}
                      status={acts ? "Can act without you" : "Reports only"} tone={acts ? "bad" : "neutral"} last={index === s.schedules.length - 1}
                    />
                  );
                })}
              </Group>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Outside sources studied">
        <Loadable resource={upstreams} rows={2}>
          {(u) => (
            <View>
              <T variant="caption" className="mb-item">{u.honesty}</T>
              <Group>
                {u.upstreams.map((up, index) => (
                  <Row
                    key={up.id} title={up.name} detail={`${up.license} · ${up.integrationMode}`} value={up.skillCount !== undefined ? tr("{n} skills", { n: up.skillCount }) : undefined}
                    status={up.executed || up.vendored || up.installerRun ? "Its code has been run or copied" : "Read only, never run"} tone={up.executed || up.vendored || up.installerRun ? "bad" : "neutral"} last={index === u.upstreams.length - 1}
                  />
                ))}
              </Group>
            </View>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function VentureRulesScreen() {
  return <Scoped>{(workspaceId) => <VentureRules workspaceId={workspaceId} />}</Scoped>;
}
