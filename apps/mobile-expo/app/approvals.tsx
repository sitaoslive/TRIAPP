import { router } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { SegmentedControl } from "@/components/native";
import { ActionButton, ConfirmSheet, EmptyLine, ErrorBlock, ListRow, Pill, Scoped, Screen, Skeleton, StaleNote, T } from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { type ApprovalGroup, approvalContext, approvalState, checkBeforeDeciding, groupApprovals, overDailyCap, readBackDecision, shortHash } from "@/lib/tri/approvals";
import { reauthAllows } from "@/lib/tri/guards";
import { dateTime, humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { invalidate } from "@/lib/tri/resourceCache";
import type { TApproval } from "@/lib/tri/schemas";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";
import { useResource } from "@/lib/tri/useResource";

type Item =
  | { kind: "group"; key: string; group: ApprovalGroup<TApproval>; first: boolean }
  | { kind: "approval"; key: string; a: TApproval; index: number; count: number; businessId: string | null };

type Filter = "pending" | "approved" | "rejected" | "expired";
const EMPTY: Record<Filter, string> = {
  pending: "Nothing is waiting for your approval.",
  approved: "You have not approved anything in this workspace yet.",
  rejected: "You have not rejected anything in this workspace yet.",
  expired: "No request has expired without a decision.",
};

function Approvals({ workspaceId }: { workspaceId: string }) {
  const { api, confirmSensitive, demo } = useTri();
  const toast = useToast();
  const [checking, setChecking] = useState(false);
  const [filter, setFilter] = useState<Filter>("pending");
  const list = useResource(`approvals:${workspaceId}:${filter}`, (signal) => api.approvals(workspaceId, filter, { signal }));
  // Businesses are read only to gather waiting requests by the business they apply to, and to show its spend caps.
  const businesses = useResource(`businesses:${workspaceId}`, (signal) => api.businesses(workspaceId, { signal }));
  const [target, setTarget] = useState<{ approval: TApproval; decision: "approved" | "rejected" } | null>(null);
  const decide = useAction((approvalId: string, decision: "approved" | "rejected", reason: string) =>
    api.decideApproval({ workspaceId, approvalId, decision, reason }),
  );

  const ask = async (approval: TApproval, decision: "approved" | "rejected") => {
    // Approving can spend money or act outside TRI: prove it is the owner first, where the phone can.
    if (decision === "approved") {
      const proof = reauthAllows(await confirmSensitive(tr("Confirm it is you to approve this")), demo);
      if (proof === "stop") return;
      if (proof === "needs_lock") {
        toast.show({ message: tr("Set a screen lock on this phone first. Approving needs proof that it is you."), symbol: "lock" });
        return;
      }
    }
    decide.reset();
    setTarget({ approval, decision });
  };
  const send = async (reason: string) => {
    if (!target || checking) return;
    const target_ = target;
    // The owner decides on what is on screen: read the request again and refuse if the server now holds something else.
    setChecking(true);
    const fresh = await api.approvals(workspaceId, "pending").then((r) => r.approvals, () => null);
    setChecking(false);
    const check = checkBeforeDeciding(target_.approval, fresh, Date.now());
    if (check !== "ok") {
      setTarget(null);
      if (check !== "unreachable") invalidate(`approvals:${workspaceId}`);
      toast.show({
        message: tr(check === "unreachable" ? "Could not re-check this request with the server. Nothing was sent."
          : check === "changed" ? "This request changed after you opened it. Nothing was sent. Read it again before deciding."
          : check === "expired" ? "This request has expired. Nothing was sent."
          : "This request is no longer waiting for a decision. Nothing was sent."),
        symbol: "exclamationmark.triangle",
      });
      return;
    }
    const done = await decide.run(target_.approval.id, target_.decision, reason);
    if (!done) return;
    setTarget(null);
    // Read the decision back from the server before saying it is done.
    const listed = await api.approvals(workspaceId, target_.decision).then((r) => r.approvals, () => null);
    const confirmed = readBackDecision(listed, target_.approval.id, target_.decision) === "confirmed";
    invalidate(`approvals:${workspaceId}`);
    invalidate(`briefing:${workspaceId}`);
    invalidate(`audit:${workspaceId}`);
    toast.show(confirmed
      ? { message: tr(done.approval.status === "approved" ? "Approved · confirmed by the server" : "Rejected · confirmed by the server"), symbol: "checkmark.circle" }
      : { message: tr("Sent, but the server has not confirmed it yet. Refresh before relying on it."), symbol: "exclamationmark.triangle" });
  };
  const approvals = list.data?.approvals;
  const known = businesses.data?.businesses ?? null;
  const items = useMemo<Item[]>(() => {
    const all = approvals ?? [];
    if (filter !== "pending") return all.map((a, index) => ({ kind: "approval", key: a.id, a, index, count: all.length, businessId: null }));
    const groups = groupApprovals(all, known);
    return groups.flatMap((group, g): Item[] => [
      { kind: "group", key: group.key, group, first: g === 0 },
      ...group.items.map((a, index): Item => ({ kind: "approval", key: a.id, a, index, count: group.items.length, businessId: group.business?.id ?? null })),
    ]);
  }, [approvals, known, filter]);

  return (
    <>
      <Screen
        refreshing={list.refreshing} onRefresh={list.refresh}
        list={{
          data: items,
          keyExtractor: (item) => item.key,
          empty: list.data ? <EmptyLine text={EMPTY[filter]} /> : list.error ? <ErrorBlock resource={list} /> : <Skeleton rows={3} />,
          renderItem: (item) => item.kind === "group" ? (
            <View className={item.first ? "mb-item" : "mb-item mt-group"}>
              <View className="flex-row items-center gap-stack">
                <View className="h-[14px] w-[2px] bg-primary" />
                <T variant="caption" className="flex-1 font-semi uppercase tracking-[1.4px] text-foreground" accessibilityRole="header">{item.group.business ? item.group.name : humanize(item.group.name)}</T>
                {item.group.business ? <ActionButton label="Open business" kind="quiet" onPress={() => router.push(`/business/${item.group.business!.id}`)} /> : null}
              </View>
              <T variant="caption" className="mt-inline">
                {tr(item.group.items.length === 1 ? "1 request · costs up to {total}" : "{n} requests · together up to {total}", { n: item.group.items.length, total: money(item.group.totalCents) })}
                {item.group.soonest !== null ? ` · ${tr("first expires {when}", { when: dateTime(new Date(item.group.soonest).toISOString()) })}` : ""}
              </T>
              {!item.group.business ? <T variant="caption" className="mt-inline">These are not tied to one business, so they are kept together by what they do.</T> : null}
            </View>
          ) : ((a: TApproval, index: number, count: number, businessId: string | null) => {
            const business = businessId ? known?.find((b) => b.id === businessId) : undefined;
            const over = overDailyCap(a.estimatedCostCents, business?.budget);
            const look = approvalContext(a.actionType);
            return (
            <ListRow index={index} count={count}>
              <View className={index === count - 1 ? "px-inset py-inset" : "border-b-hairline border-border px-inset py-inset"}>
                <T variant="heading">{a.summary}</T>
                <T variant="caption" className="mt-inline">{tr("{action} · requested by {who} · {when}", { action: humanize(a.actionType), who: a.requestedBy, when: dateTime(a.createdAt) })}</T>
                <T variant="caption" className="mt-inline">{tr("Applies to: {target}", { target: a.targetId })}</T>
                <T variant="caption" className="mt-inline">
                  {shortHash(a.payloadHash) ? tr("Exact version: {hash}", { hash: shortHash(a.payloadHash) ?? "" }) : tr("Exact version: not provided by the server")}
                </T>
                <View className="mt-item flex-row items-baseline justify-between gap-item">
                  <T variant="caption" className="flex-1">Costs up to</T>
                  <T variant="figure">{money(a.estimatedCostCents)}</T>
                </View>
                {business ? (
                  <View className="mt-inline">
                    <T variant="caption">{tr("This business may spend {day} a day and {month} a month.", { day: money(business.budget.dailySpendCapMinor, business.budget.currency), month: money(business.budget.monthlySpendCapMinor, business.budget.currency) })}</T>
                    {over ? <Pill text="Costs more than this business's daily cap" tone="warn" className="mt-inline" /> : null}
                  </View>
                ) : null}
                {a.status === "pending" && approvalState(a, Date.now()) === "expired" ? (
                  <View className="mt-item">
                    <Pill text="Expired" tone="bad" />
                    <T variant="caption" className="mt-inline">{tr("This request ran out on {when} and can no longer be decided.", { when: dateTime(a.expiresAt) })}</T>
                  </View>
                ) : a.status === "pending" ? (
                  <View>
                    <T variant="caption" className="mt-inline">{tr("Expires {when}", { when: dateTime(a.expiresAt) })}</T>
                    <View className="mt-item rounded-control border-hairline border-border px-inset py-item">
                      <T variant="caption"><T variant="caption" className="font-semi text-foreground">{tr("If you approve: ")}</T>{tr("TRI may do this once, spending up to {amount}.", { amount: money(a.estimatedCostCents) })}</T>
                      <T variant="caption" className="mt-inline"><T variant="caption" className="font-semi text-foreground">{tr("If you reject: ")}</T>{tr("nothing is done and nothing is spent.")}</T>
                    </View>
                    {look ? <ActionButton label={look.label} kind="quiet" className="mt-item" onPress={() => router.push(look.route as never)} /> : null}
                    <View className="mt-item flex-row gap-item">
                      <ActionButton label="Reject" kind="quiet" className="flex-1" onPress={() => void ask(a, "rejected")} />
                      <ActionButton label="Approve" className="flex-1" onPress={() => void ask(a, "approved")} />
                    </View>
                  </View>
                ) : (
                  <View className="mt-item">
                    <Pill text={humanize(a.status)} tone={a.status === "approved" ? "good" : a.status === "rejected" ? "bad" : "neutral"} />
                    {a.decisionReason ? <T variant="caption" className="mt-inline">{tr("Reason: {reason}", { reason: a.decisionReason })}</T> : null}
                    {a.decidedAt ? <T variant="caption" className="mt-inline">{tr("Decided {when} by {who}", { when: dateTime(a.decidedAt), who: a.decidedBy ?? tr("unknown") })}</T> : null}
                  </View>
                )}
              </View>
            </ListRow>
            );
          })(item.a, item.index, item.count, item.businessId),
        }}
      >
        <View className="mb-inset">
          <T variant="caption" className="mb-item">Read each request, look at what it is about, then approve or reject it. Nothing here happens until you decide.</T>
          <SegmentedControl<Filter>
            options={[{ label: tr("Waiting"), value: "pending" }, { label: tr("Approved"), value: "approved" }, { label: tr("Rejected"), value: "rejected" }, { label: tr("Expired"), value: "expired" }]}
            value={filter} onChange={setFilter}
          />
          <View className="mt-item"><StaleNote resource={list} /></View>
        </View>
      </Screen>
      <ConfirmSheet
        visible={target !== null}
        title={target?.decision === "approved" ? "Approve this?" : "Reject this?"}
        consequence={target
          ? target.decision === "approved"
            ? tr("TRI may then carry out “{summary}”, spending up to {amount}. The decision cannot be changed afterwards.", { summary: target.approval.summary, amount: money(target.approval.estimatedCostCents) })
            : tr("TRI will not carry out “{summary}”. The decision cannot be changed afterwards.", { summary: target.approval.summary })
          : ""}
        confirmLabel={target?.decision === "approved" ? "Approve" : "Reject"}
        danger={target?.decision === "rejected"}
        reasonLabel="Reason (kept in the audit log)"
        busy={decide.busy || checking} error={decide.error}
        onConfirm={(reason) => void send(reason)}
        onClose={() => setTarget(null)}
      />
    </>
  );
}

export default function ApprovalsScreen() {
  return <Scoped>{(workspaceId) => <Approvals workspaceId={workspaceId} />}</Scoped>;
}
