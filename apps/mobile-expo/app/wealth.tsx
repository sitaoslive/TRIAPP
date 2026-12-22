import { View } from "react-native";

import { EmptyLine, Group, Loadable, Meter, Pill, Readout, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const READY_TONE: Record<string, "good" | "warn" | "bad" | "neutral"> = { VERIFIED: "good", PARTIALLY_VERIFIED: "warn", BLOCKED: "bad" };

function Wealth({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const center = useResource(`wealthCenter:${workspaceId}`, (signal) => api.wealthCenter(workspaceId, { signal }));
  const readiness = useResource(`wealthReadiness:${workspaceId}`, (signal) => api.wealthReadiness(workspaceId, { signal }));
  const lines = useResource(`forecastVsActual:${workspaceId}`, (signal) => api.forecastVsActual(workspaceId, { signal }));
  const ventures = useResource(`wealthVentures:${workspaceId}`, (signal) => api.wealthVentures(workspaceId, { signal }));
  const art = useResource(`artCollections:${workspaceId}`, (signal) => api.artCollections(workspaceId, { signal }));
  const playbooks = useResource(`playbooks:${workspaceId}`, (signal) => api.playbooks(workspaceId, { signal }));
  const all = [center, readiness, lines, ventures, art, playbooks];

  return (
    <Screen refreshing={center.refreshing} onRefresh={() => all.forEach((r) => r.refresh())}>
      <Loadable resource={center} rows={5}>
        {({ report: c }) => (
          <View>
            <Pill text={tr("Stage: {stage}", { stage: humanize(c.operatingStage.toLowerCase()) })} tone="accent" />
            <T variant="display" className="mt-stack" accessibilityRole="header">Verified money only</T>
            <T variant="caption" className="mt-inline">{c.aspirationalDisclosure}</T>
            <View className="mt-group flex-row gap-stack">
              <Readout label="Collected revenue" value={money(c.verifiedFinancials.collectedRevenueCents)} />
              <Readout label="Net profit" value={money(c.verifiedFinancials.netProfitCents)} lit={c.verifiedFinancials.netProfitCents > 0} />
            </View>
            <Section title="Verified figures" note={tr("From the server's ledger, as of {when}.", { when: dateTime(c.generatedAt) })}>
              <Group>
                <Row title="Gross sales" value={money(c.verifiedFinancials.grossSalesCents)} />
                <Row title="Cash settled" value={money(c.verifiedFinancials.settledCashCents)} />
                <Row title="Refunds" value={money(c.verifiedFinancials.refundsCents)} />
                <Row title="Chargebacks" value={money(c.verifiedFinancials.chargebacksCents)} />
                <Row title="Payment fees" value={money(c.verifiedFinancials.paymentFeesCents)} />
                <Row title="Provider costs" value={money(c.verifiedFinancials.providerCostsCents)} />
                <Row title="Operating expenses" value={money(c.verifiedFinancials.operatingExpensesCents)} last />
              </Group>
            </Section>
            <Section title="Milestones" note="Each is measured against verified monthly profit. A goal is never shown as a forecast or a result.">
              <Group>
                {c.milestones.map((m, index) => (
                  <View key={m.id}>
                    <Meter name={m.label} done={Math.max(0, m.currentVerifiedProfitCents)} of={m.targetMonthlyProfitCents} />
                    <Row
                      title={m.achieved ? "Reached" : tr("{gap} to go", { gap: money(m.remainingGapCents) })} detail={m.nextRecommendedAction}
                      status={m.aspirationalOnly ? "Goal only" : humanize(m.confidence)} tone={m.achieved ? "good" : "neutral"} last={index === c.milestones.length - 1}
                    />
                  </View>
                ))}
              </Group>
            </Section>
            <Section title="On record">
              <Group>
                <Row title="Active ventures" value={count(c.activeVenturesCount)} />
                <Row title="Ideas captured" value={count(c.capturedIdeasCount)} />
                <Row title="Art collections" value={count(c.artCollectionsCount)} />
                <Row title="Validated playbooks" value={count(c.validatedPlaybooksCount)} last />
              </Group>
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="Ready to run on its own?" note="The server's own judgement, area by area. Only verified evidence counts.">
        <Loadable resource={readiness} rows={4}>
          {({ readiness: r }) => (
            <View>
              <Pill text={r.fullyAutonomousReady ? "Ready to run on its own" : "Not ready to run on its own"} tone={r.fullyAutonomousReady ? "good" : "warn"} className="mb-item" />
              <Group>
                {Object.entries(r.dimensions).map(([area, state]) => <Row key={area} title={humanize(area.replace(/Readiness$/, ""))} status={humanize(state.toLowerCase())} tone={READY_TONE[state] ?? "neutral"} />)}
                <Row title="Evidence counted" detail={tr("Products: {a} · Funnels: {b} · Paid orders: {c} · Deliveries: {d} · Playbooks: {e}", {
                  a: r.evidenceSummary.activeProductsCount, b: r.evidenceSummary.publishedVerifiedFunnelsCount, c: r.evidenceSummary.verifiedPaidOrdersCount,
                  d: r.evidenceSummary.deliveryRecordsCount, e: r.evidenceSummary.activePlaybooksCount,
                })} last />
              </Group>
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Forecast against actual" note="By business. A forecast is a plan; only the actual column is verified.">
        <Loadable resource={lines} rows={2}>
          {({ lines: list }) => list.length === 0 ? <EmptyLine text="The ledger has no entry yet, so there is nothing to compare." /> : (
            <Group>
              {list.map((l, index) => (
                <Row key={l.groupKey} title={l.groupKey} detail={tr("Forecast {f} · Actual {a}", { f: money(l.forecastNetMinor, l.currency), a: money(l.actualNetMinor, l.currency) })} value={money(l.varianceMinor, l.currency)} last={index === list.length - 1} />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Venture proposals" note="A venture launches only when all ten gates pass, the last being your approval.">
        <Loadable resource={ventures} rows={2}>
          {({ ventures: list }) => list.length === 0 ? <EmptyLine text="No venture has been proposed yet." /> : (
            <View className="gap-item">
              {list.map((v) => {
                const gates = Object.values(v.gates);
                return (
                  <Group key={v.id}>
                    <Row title={v.name} detail={v.problemStatement} status={v.launchApproved ? "Launch approved" : humanize(v.operatingStage.toLowerCase())} tone={v.launchApproved ? "good" : "neutral"} />
                    <Meter name="Launch gates passed" done={gates.filter(Boolean).length} of={gates.length} />
                    <Row title="Estimated price and cost per unit" value={`${money(v.estimatedUnitPriceCents)} / ${money(v.estimatedUnitCostCents)}`} detail="An estimate, not a result." />
                    <Row title="Validation budget" value={money(v.validationBudgetCents)} last />
                  </Group>
                );
              })}
            </View>
          )}
        </Loadable>
      </Section>

      <Section title="Art collections">
        <Loadable resource={art} rows={2}>
          {({ collections }) => collections.length === 0 ? <EmptyLine text="No art collection has been costed yet." /> : (
            <Group>
              {collections.map((a, index) => (
                <Row
                  key={a.id} title={a.title} detail={tr("{tier} · edition of {n} · cost per piece {cost}", { tier: humanize(a.tier), n: a.editionSize, cost: money(a.totalDirectCostCents) })}
                  status={!a.manufacturable ? "Cannot be made yet" : a.economicallyViable ? "Covers its costs" : "Does not cover its costs"} tone={a.manufacturable && a.economicallyViable ? "good" : "warn"}
                  value={money(a.contributionMarginCents)} last={index === collections.length - 1}
                />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>

      <Section title="Playbooks" note="Repeatable routines. One marked as needing approval never runs without you.">
        <Loadable resource={playbooks} rows={2}>
          {({ playbooks: list }) => list.length === 0 ? <EmptyLine text="No playbook has been written yet." /> : (
            <Group>
              {list.map((p, index) => (
                <Row
                  key={p.id} title={p.title} detail={tr("{category} · {steps} steps · risk {risk} · estimated cost {cost}", { category: humanize(p.category), steps: p.steps.length, risk: p.riskLevel, cost: money(p.estimatedCostCents) })}
                  status={p.validated ? "Validated" : "Not validated"} tone={p.validated ? "good" : "neutral"} value={p.approvalRequired ? tr("Needs approval") : null} last={index === list.length - 1}
                />
              ))}
            </Group>
          )}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function WealthScreen() {
  return <Scoped>{(workspaceId) => <Wealth workspaceId={workspaceId} />}</Scoped>;
}
