import { router } from "expo-router";
import { View } from "react-native";

import { Evidence, Group, Loadable, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { money } from "@/lib/tri/format";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

function Finance({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const { api } = useTri();
  const pnl = useResource(`pnl:${workspaceId}`, (signal) => api.pnl(workspaceId, { signal }));
  const routing = useResource(`routing:${workspaceId}`, (signal) => api.routingDashboard(workspaceId, { signal }));
  const orders = useResource(`orders:${workspaceId}`, (signal) => api.commerceOrders(workspaceId, { signal }));

  return (
    <Screen refreshing={pnl.refreshing} onRefresh={() => { pnl.refresh(); routing.refresh(); orders.refresh(); }}>
      <Loadable resource={pnl} rows={5}>
        {({ summary: s }) => (
          <View>
            <T variant="caption" className="uppercase tracking-[1px]">Net profit</T>
            <T variant="display" className="mt-inline text-[48px] leading-[56px]" adjustsFontSizeToFit numberOfLines={1}>{money(s.netProfitCents)}</T>
            <Evidence basis="Verified" source="Commerce ledger" workspace={workspaceName} />

            <Section title="Money in">
              <Group>
                <Row title="Gross sales" value={money(s.grossSalesCents)} />
                <Row title="Collected" value={money(s.collectedRevenueCents)} />
                <Row title="Settled to your bank" value={money(s.settledCashCents)} last />
              </Group>
            </Section>
            <Section title="Money out">
              <Group>
                <Row title="Refunds" value={money(s.refundsCents)} />
                <Row title="Chargebacks" value={money(s.chargebacksCents)} />
                <Row title="Payment fees" value={money(s.paymentFeesCents)} />
                <Row title="Provider costs" value={money(s.providerCostsCents)} />
                <Row title="Operating expenses" value={money(s.operatingExpensesCents)} last />
              </Group>
            </Section>
          </View>
        )}
      </Loadable>

      <Section title="AI spend" note="Estimated from routing decisions, not from provider invoices." action={{ label: "Optimizer", onPress: () => router.push("/optimizer") }}>
        <Loadable resource={routing} rows={1}>
          {({ dashboard }) => <Group><Row title="Estimated model cost" value={money(dashboard.totalEstimatedCostCents)} last /></Group>}
        </Loadable>
      </Section>

      <Section title="Orders" note="Payment, entitlement and delivery state from the server (GET /v1/commerce/orders).">
        <Loadable resource={orders} rows={2}>
          {({ orders: list }) => <Records records={list} limit={20} empty="No order has been recorded yet." />}
        </Loadable>
      </Section>

      <Section title="More">
        <Group>
          <Row title="Weekly review" icon="calendar" onPress={() => router.push("/review")} />
          <Row title="Revenue" icon="chart.line.uptrend.xyaxis" last onPress={() => router.push("/revenue")} />
        </Group>
      </Section>
    </Screen>
  );
}

export default function FinanceScreen() {
  return <Scoped>{(workspaceId, workspaceName) => <Finance workspaceId={workspaceId} workspaceName={workspaceName} />}</Scoped>;
}
