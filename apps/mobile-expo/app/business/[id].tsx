import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";

import { EmptyLine, Evidence, Group, Loadable, Pill, Readout, Row, Scoped, Screen, Section, T, toneFor } from "@/components/tri";
import { dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import type { FinanceReport } from "@/lib/tri/schemas";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";
import type { z } from "zod";

type Report = z.infer<typeof FinanceReport>["report"];

/** One basis at a time: the server never mixes forecast with actual, and neither does this screen. */
function Totals({ report, empty }: { report: Report; empty: string }) {
  if (report.totals.length === 0) return <EmptyLine text={empty} />;
  return (
    <Group>
      {report.totals.map((t, index) => (
        <View key={t.currency}>
          <Row title="Net" value={money(t.netMinor, t.currency)} />
          <Row title="Sales" value={money(t.grossSalesMinor, t.currency)} />
          <Row title="Royalties earned" value={money(t.royaltiesEarnedMinor, t.currency)} />
          <Row title="Refunds and chargebacks" value={money(t.refundsMinor + t.chargebacksMinor, t.currency)} />
          <Row title="Fees and costs" value={money(t.feesMinor + t.costsMinor, t.currency)} />
          <Row title="Ledger entries" value={String(t.entryCount)} last={index === report.totals.length - 1} />
        </View>
      ))}
    </Group>
  );
}

function Business({ workspaceId, workspaceName, id }: { workspaceId: string; workspaceName: string; id: string }) {
  const { api } = useTri();
  const detail = useResource(`business:${workspaceId}:${id}`, (signal) => api.business(workspaceId, id, { signal }));
  const actual = useResource(`financeReport:${workspaceId}:${id}:actual`, (signal) => api.financeReport(workspaceId, "actual", id, { signal }));
  const forecast = useResource(`financeReport:${workspaceId}:${id}:forecast`, (signal) => api.financeReport(workspaceId, "forecast", id, { signal }));

  return (
    <Screen refreshing={detail.refreshing} onRefresh={() => { detail.refresh(); actual.refresh(); forecast.refresh(); }}>
      <Loadable resource={detail} rows={5}>
        {({ business: b }) => (
          <View>
            <T variant="display" accessibilityRole="header">{b.name}</T>
            <Pill text={humanize(b.status)} tone={toneFor(b.status)} className="mt-stack" />
            {b.statusReason ? <T variant="caption" className="mt-stack text-foreground">{b.statusReason}</T> : null}
            <Evidence basis="Confirmed" source="Business registry" workspace={workspaceName} at={dateTime(b.updatedAt)} />

            <View className="mt-group flex-row gap-stack">
              <Readout label="Daily spend cap" value={money(b.budget.dailySpendCapMinor, b.budget.currency)} />
              <Readout label="Monthly spend cap" value={money(b.budget.monthlySpendCapMinor, b.budget.currency)} />
            </View>
            <T variant="caption" className="mt-stack">Prepaid only. A cap of zero means this business cannot spend.</T>

            <Section title="How it runs">
              <Group>
                <Row title="Type" value={humanize(b.typeId)} />
                <Row title="Brand" value={humanize(b.brandId)} />
                <Row title="Priority" value={b.priority} />
                <Row title="Automation" value={humanize(b.automationMode)} />
                <Row title="Created" value={dateTime(b.createdAt)} last />
              </Group>
              {b.notes ? <T variant="caption" className="mt-item">{tr("Operator note, not evidence: {note}", { note: b.notes })}</T> : null}
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="Actual results" note="From the server's ledger for this business.">
        <Loadable resource={actual} rows={3}>
          {({ report }) => <Totals report={report} empty="The ledger has no entry for this business yet." />}
        </Loadable>
      </Section>

      <Section title="Forecast" note="A plan, never a result. Kept apart from actual figures.">
        <Loadable resource={forecast} rows={2}>
          {({ report }) => <Totals report={report} empty="No forecast has been recorded for this business." />}
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function BusinessScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Scoped>{(workspaceId, workspaceName) => <Business workspaceId={workspaceId} workspaceName={workspaceName} id={String(id)} />}</Scoped>;
}
