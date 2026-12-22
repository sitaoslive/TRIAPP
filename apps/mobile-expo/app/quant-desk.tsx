import { router } from "expo-router";
import { View } from "react-native";

import { ActionButton, EmptyLine, Group, Loadable, Pill, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, dateTime, humanize } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

/** The division account reports plain amounts with no currency field, so they are shown as the server sent them. */
const amount = (value: number) => (Number.isFinite(value) ? value.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "UNKNOWN");
const share = (value: number) => `${Math.round(value * 100)}%`;

function QuantDesk({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const policy = useResource(`quantRisk:${workspaceId}`, (signal) => api.quantRiskPolicy(workspaceId, { signal }));
  const division = useResource(`quantDivision:${workspaceId}`, (signal) => api.quantDivision(workspaceId, { signal }));
  const desk = useResource(`quantDesk:${workspaceId}`, (signal) => api.quantDesk(workspaceId, { signal }));
  const brokers = useResource(`quantBrokers:${workspaceId}`, (signal) => api.quantBrokers(workspaceId, { signal }));
  const upstream = useResource(`quantUpstream:${workspaceId}`, (signal) => api.quantUpstream(workspaceId, { signal }));
  const all = [policy, division, desk, brokers, upstream];

  return (
    <Screen refreshing={policy.refreshing} onRefresh={() => all.forEach((r) => r.refresh())}>
      <Loadable resource={policy} rows={5}>
        {(p) => {
          const allowed = Object.entries(p.riskLimits.capabilities).filter(([, v]) => v === true).map(([k]) => humanize(k.replace(/^allow/, "")));
          return (
            <View>
              <Pill text={p.liveEnabled ? "Live trading on" : "Paper only"} tone={p.liveEnabled ? "bad" : "neutral"} />
              <T variant="display" className="mt-stack" accessibilityRole="header">{p.liveEnabled ? "Real money can be traded" : "No real money is traded"}</T>
              <T variant="caption" className="mt-inline">{tr("Mode reported by the server: {mode}. Simulated results are never counted as revenue.", { mode: humanize(p.mode) })}</T>

              <Section title="Halts in force">
                {p.halts.length === 0 ? <EmptyLine text="No pause or stop is in force." /> : (
                  <Group>
                    {p.halts.map((h, index) => (
                      <Row key={`${h.scope}:${h.scopeId}:${h.setAt}`} title={`${humanize(h.scope)} ${h.scopeId === "*" ? "" : h.scopeId}`.trim()} detail={tr("{reason} · set by {who}, {when}", { reason: h.reason, who: h.setBy, when: dateTime(h.setAt) })} status={humanize(h.level)} tone="warn" last={index === p.halts.length - 1} />
                    ))}
                  </Group>
                )}
                <ActionButton label="Pause or stop trading" kind="quiet" icon="power" className="mt-item" onPress={() => router.push("/emergency")} />
              </Section>

              <Section title="Risk limits" note="The ceilings every order is checked against. Amounts are shown as the server reports them.">
                <Group>
                  <Row title="Largest single order" value={amount(p.riskLimits.maxOrderNotional)} />
                  <Row title="Largest position" value={amount(p.riskLimits.maxPositionNotional)} />
                  <Row title="Largest loss in a day" value={amount(p.riskLimits.maxDailyLoss)} />
                  <Row title="Largest fall from a peak" value={share(p.riskLimits.maxDrawdownPct)} />
                  <Row title="Share of the account invested" value={share(p.riskLimits.maxGrossExposurePct)} />
                  <Row title="Share in one asset" value={share(p.riskLimits.maxAssetExposurePct)} />
                  <Row title="Orders in an hour" value={count(p.riskLimits.maxOrdersPerHour)} />
                  <Row title="Cash always kept back" value={amount(p.riskLimits.minCashReserve)} />
                  <Row title="What may be traded" detail={p.riskLimits.universe.join(", ") || tr("Nothing is on the list")} />
                  <Row title="Strategies allowed" detail={p.riskLimits.authorizedStrategies.join(", ") || tr("None")} />
                  <Row title="Riskier methods allowed" detail={allowed.join(", ") || tr("None: no shorting, leverage, margin, options, futures or derivatives")} status={allowed.length > 0 ? "Allowed" : undefined} tone="warn" last />
                </Group>
              </Section>
            </View>
          );
        }}
      </Loadable>

      <Section title="Division account">
        <Loadable resource={division} rows={4}>
          {({ report: r, honesty }) => (
            <View>
              <T variant="caption" className="mb-item">{honesty}</T>
              <Group>
                <Row title="Trading capital" value={amount(r.tradingCapital)} detail="Money put in to trade with. Not revenue." />
                <Row title="Verified business revenue" value={amount(r.verifiedBusinessRevenue)} />
                <Row title="Operating profit" value={amount(r.operatingProfit)} />
                <Row title="Cash available to the business" value={amount(r.availableBusinessCash)} />
                <Row title="Verified trading losses" value={amount(r.verifiedTradingLosses)} status={r.riskBudget.verifiedLossBudgetBreached ? "Loss budget breached" : undefined} tone="bad" />
                <Row title="Running costs" value={amount(r.operationalExpenses)} />
                <Row title="Simulated result" value={amount(r.simulatedPnl.amount)} detail="Simulated. Left out of revenue, profit and cash." status={r.simulatedPnl.includedInRevenue || r.simulatedPnl.includedInOperatingProfit || r.simulatedPnl.includedInAvailableCash ? "Counted as real money" : "Kept apart"} tone={r.simulatedPnl.includedInRevenue || r.simulatedPnl.includedInOperatingProfit || r.simulatedPnl.includedInAvailableCash ? "bad" : "neutral"} />
                <Row title="Capital ceiling" value={amount(r.riskBudget.maxTradingCapital)} detail={tr("{used} used · {entries} ledger entries", { used: share(r.riskBudget.capitalUtilization), entries: r.entryCount })} last />
              </Group>
              <T variant="caption" className="mt-item">{r.disclaimer}</T>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Desk routines" note="What the desk does on its own, on paper. None of it places a real order.">
        <Loadable resource={desk} rows={3}>
          {(d) => (
            <View className="gap-item">
              {d.workflows.map((w) => (
                <Group key={w.id}>
                  <Row title={humanize(w.id)} value={humanize(w.cadence)} status={humanize(w.mode)} tone="neutral" detail={w.coordinator} />
                  {w.steps.map((step) => <Row key={step.id} title={step.description} />)}
                  <Row title="Must pass before it counts" detail={w.checkpoints.map(humanize).join(", ")} last />
                </Group>
              ))}
              <Group>
                <Row title="SENTINEL checks every strategy for" detail={d.sentinelChecklist.map(humanize).join(", ")} />
                <Row title="AI models used, in order" detail={d.omniRoutePolicy.order.map(humanize).join(", ")} value={tr("${cap} a day at most", { cap: d.omniRoutePolicy.neokensDailyCapUsd })} />
                <Row title="Automatic top-up" status={d.omniRoutePolicy.autoTopUp ? "On" : "Off"} tone={d.omniRoutePolicy.autoTopUp ? "bad" : "neutral"} />
                <Row title="Research models can reach broker credentials" status={d.omniRoutePolicy.brokerCredentialsAccessibleToResearchModels ? "Yes" : "No"} tone={d.omniRoutePolicy.brokerCredentialsAccessibleToResearchModels ? "bad" : "neutral"} last />
              </Group>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Brokers">
        <Loadable resource={brokers} rows={3}>
          {(b) => (
            <View>
              <T variant="caption" className="mb-item">{b.honesty}</T>
              {b.brokers.length === 0 ? <EmptyLine text="The server lists no broker." /> : (
                <Group>
                  {b.brokers.map((broker, index) => (
                    <Row
                      key={broker.id} title={broker.name} detail={`${broker.supportedAssetClasses.map(humanize).join(", ")} · ${broker.geographicRestrictions}`}
                      status={tr("Practice account: {state}", { state: broker.sandboxAvailability })} tone="neutral" value={broker.defaultEnvironment === "none" ? tr("Not set up") : humanize(broker.defaultEnvironment)} last={index === b.brokers.length - 1}
                    />
                  ))}
                </Group>
              )}
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Strategy research">
        <Loadable resource={upstream} rows={3}>
          {(u) => (
            <View>
              <T variant="caption" className="mb-item">{u.honesty}</T>
              <Group>
                <Row title="Source studied" detail={`${u.repo} · ${u.license}`} status={humanize(u.integration)} tone="neutral" />
                {u.certificationMatrix.map((s, index) => (
                  <Row
                    key={s.id} title={u.strategies.find((x) => x.id === s.id)?.name ?? s.id} detail={tr("Backtest: {a} · Unseen data: {b} · Paper: {c}", { a: humanize(s.backtest), b: humanize(s.outOfSample), c: humanize(s.paper) })}
                    status={s.liveCertified ? "Certified for real money" : humanize(s.certificationStatus)} tone={s.liveCertified ? "bad" : "neutral"} last={index === u.certificationMatrix.length - 1 && u.desks.length === 0}
                  />
                ))}
                {u.desks.map((desk, index) => (
                  <Row key={desk.id} title={desk.trinityCapability} detail={tr("Named after {firm} upstream. Not a partnership or an official integration.", { firm: desk.namedAfter })} status={desk.officialIntegration || desk.partnership ? "Claims a partnership" : "Research mapping only"} tone={desk.officialIntegration || desk.partnership ? "bad" : "neutral"} last={index === u.desks.length - 1} />
                ))}
              </Group>
            </View>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function QuantDeskScreen() {
  return <Scoped>{(workspaceId) => <QuantDesk workspaceId={workspaceId} />}</Scoped>;
}
