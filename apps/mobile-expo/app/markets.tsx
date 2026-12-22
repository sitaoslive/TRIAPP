import { View } from "react-native";

import { EmptyLine, Group, Loadable, Meter, Pill, Readout, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Markets({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const pilot = useResource(`pilotReport:${workspaceId}`, (signal) => api.pilotReport(workspaceId, { signal }));
  const unit = useResource(`unitEconomics:${workspaceId}`, (signal) => api.unitEconomics(workspaceId, { signal }));
  const markets = useResource("markets", (signal) => api.markets(workspaceId, { signal }));
  const portfolio = useResource(`portfolio:${workspaceId}`, (signal) => api.portfolio(workspaceId, { signal }));
  const actors = useResource("apifyActors", (signal) => api.apifyActors(workspaceId, { signal }));
  const upstreams = useResource(`growthUpstreams:${workspaceId}`, (signal) => api.growthUpstreams(workspaceId, { signal }));
  const roles = useResource("acquisitionRoles", (signal) => api.acquisitionRoles(workspaceId, { signal }));
  const customers = useResource(`customers:${workspaceId}`, (signal) => api.commerceCustomers(workspaceId, { signal }));
  const funnels = useResource(`funnels:${workspaceId}`, (signal) => api.commerceFunnels(workspaceId, { signal }));
  const all = [pilot, unit, markets, portfolio, actors, upstreams, roles, customers, funnels];

  return (
    <Screen refreshing={pilot.refreshing} onRefresh={() => all.forEach((r) => r.refresh())}>
      <Loadable resource={pilot} rows={4}>
        {({ report: p }) => (
          <View>
            <Pill text={p.pilotSucceeded ? "First sale verified" : "No verified sale yet"} tone={p.pilotSucceeded ? "good" : "neutral"} />
            <T variant="display" className="mt-stack" accessibilityRole="header">{p.pilotName}</T>
            <T variant="caption" className="mt-inline">{tr("Server status: {status} · reported {when}", { status: humanize(p.honestStatus), when: dateTime(p.reportedAtUtc) })}</T>
            <View className="mt-group flex-row gap-stack">
              <Readout label="Verified paid sales" value={count(p.verifiedPaidSales)} lit={p.verifiedPaidSales > 0} />
              <Readout label="Verified revenue" value={money(p.verifiedRevenueCents, p.baselineCurrency)} />
            </View>
            <Section title="Pipeline" note="Counts reported by the server for the first-sale pilot.">
              <Group>
                <Meter name="Qualified as tier A, of those researched" done={p.qualifiedTierA} of={p.prospectsResearched} />
                <Row title="Prospects researched" value={count(p.prospectsResearched)} />
                <Row title="Previews certified by SENTINEL" value={count(p.certifiedPreviews)} />
                <Row title="Contacts on the do-not-contact list" value={count(p.suppressedContacts)} />
                <Row title="Spent on acquisition" value={money(p.totalAcquisitionExpenseCents, p.baselineCurrency)} />
                <Row title="Verified net profit" value={money(p.verifiedNetProfitCents, p.baselineCurrency)} last />
              </Group>
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="What a customer costs" note="Worked out by the server from verified orders only.">
        <Loadable resource={unit} rows={3}>
          {({ unitEconomics: u }) => (
            <Group>
              <Row title="Paying customers" value={count(u.payingCustomersCount)} />
              <Row title="Cost to win one customer" value={money(u.cacCents)} detail={u.cacCents === null ? tr("Cannot be worked out: {reason}", { reason: humanize(u.cacStatus) }) : null} />
              <Row title="Active subscriptions" value={count(u.activeSubscriptionsCount)} />
              <Row title="Monthly recurring revenue" value={money(u.activeMrrCents)} />
              <Row title="Verified revenue collected" value={money(u.verifiedCollectedRevenueCents)} />
              <Row title="Verified net profit" value={money(u.verifiedNetProfitCents)} last />
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Markets" note="Where TRI may sell, and the rules it must follow in each.">
        <Loadable resource={markets} rows={3}>
          {({ markets: list }) => list.length === 0 ? <EmptyLine text="The server lists no market." /> : (
            <View className="gap-item">
              {list.map((m) => (
                <Group key={m.countryCode}>
                  <Row title={m.marketName} value={`${m.countryCode} · ${m.currency}`} detail={m.regulatoryFramework} />
                  <Row title="Allowed ways to make contact" detail={m.permittedContactChannels.map(humanize).join(", ") || tr("None")} />
                  <Row title="Priority categories" detail={m.priorityCategories.map(humanize).join(", ") || tr("None")} />
                  <Row title="Restrictions" detail={m.commercialRestrictions.map(humanize).join(", ") || tr("None")} last />
                </Group>
              ))}
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Portfolio" note="Work TRI may show to prospects. Client work needs the client's permission on record.">
        <Loadable resource={portfolio} rows={2}>
          {({ items }) => items.length === 0 ? <EmptyLine text="No portfolio piece has been registered yet." /> : (
            <Group>
              {items.map((item, index) => (
                <Row
                  key={item.id} title={item.title} detail={[humanize(item.deliverableType), item.publishingRestrictions].filter(Boolean).join(" · ")}
                  status={item.ownershipType === "authorized_client_work" ? (item.customerAuthorizationVerified ? "Client permission verified" : "Client permission not verified") : "Speculative demo"}
                  tone={item.ownershipType === "authorized_client_work" && !item.customerAuthorizationVerified ? "warn" : "neutral"} last={index === items.length - 1}
                />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Research tools allowed" note="The only data collectors the server will run, each with its own cap.">
        <Loadable resource={actors} rows={2}>
          {({ actors: list }) => list.length === 0 ? <EmptyLine text="No research tool is on the allowed list." /> : (
            <Group>
              {list.map((a, index) => (
                <Row key={a.actorId} title={a.purpose} detail={tr("{id} · up to {items} items · kept {days} days", { id: a.actorId, items: a.maxItemsAllowed, days: a.retentionDays })} value={tr("{cost} a run at most", { cost: money(a.maxCostCentsPerRun) })} last={index === list.length - 1} />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Commercial team" note="The specialist roles the server has for selling, each with its own ceiling.">
        <Loadable resource={roles} rows={3}>
          {({ roles: list }) => list.length === 0 ? <EmptyLine text="The server lists no commercial role." /> : (
            <Group>
              {list.map((role, index) => (
                <Row
                  key={role.agentId} title={role.name} detail={role.mission} value={tr("{cost} a run at most", { cost: money(role.maxCostCentsPerRun) })}
                  status={tr("Autonomy level {n}", { n: role.maxAutonomyLevel })} tone="neutral" last={index === list.length - 1}
                />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Outside sources studied">
        <Loadable resource={upstreams} rows={2}>
          {(u) => (
            <View>
              <T variant="caption" className="mb-item">{u.honesty}</T>
              <Group>
                <Row title="Growth capabilities on record" value={count(u.registryCounts.total)} />
                <Row title="Marketing skills" value={count(u.registryCounts.marketingSkills)} />
                {u.upstreams.map((up, index) => <Row key={up.id} title={up.repo} detail={`${up.license} · ${humanize(up.integrationMode)}`} status={humanize(up.verdict)} tone="neutral" last={index === u.upstreams.length - 1} />)}
              </Group>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Customers" note="Listed by the server with the email domain only, never the address.">
        <Loadable resource={customers} rows={2}>
          {({ customers: list }) => <Records records={list} empty="No customer is recorded yet." />}
        </Loadable>
      </Section>

      <Section title="Funnels">
        <Loadable resource={funnels} rows={2}>
          {({ funnels: list }) => <Records records={list} empty="No funnel is recorded yet." />}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function MarketsScreen() {
  return <Scoped>{(workspaceId) => <Markets workspaceId={workspaceId} />}</Scoped>;
}
