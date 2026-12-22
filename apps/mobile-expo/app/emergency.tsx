import { tr } from "@/lib/tri/i18n";
import { useState } from "react";

import { ConfirmSheet, EmptyLine, Group, Loadable, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { lastRecordedControl, readBackControl } from "@/lib/tri/approvals";
import { dateTime, humanize } from "@/lib/tri/format";
import { reauthAllows } from "@/lib/tri/guards";
import { invalidate } from "@/lib/tri/resourceCache";
import { useTri } from "@/lib/tri/TriProvider";
import { useAction } from "@/lib/tri/useAction";
import { useResource } from "@/lib/tri/useResource";

type Control = "workspace_halt" | "workspace_resume" | "quant_pause" | "quant_kill" | "quant_resume" | "skills_pause";

const CONTROLS: Record<Control, { title: string; detail: string; consequence: string; confirm: string; danger: boolean; done: string }> = {
  workspace_halt: {
    title: "Pause this workspace", detail: "Stops TRI from starting work here",
    consequence: "TRI stops starting new work in this workspace until you resume it. Work already handed to an outside service may still finish.",
    confirm: "Pause workspace", danger: true, done: "Workspace paused",
  },
  workspace_resume: {
    title: "Resume this workspace", detail: "Lets TRI start work here again",
    consequence: "TRI may start work in this workspace again. Anything paid still needs your approval.",
    confirm: "Resume workspace", danger: false, done: "Workspace resumed",
  },
  quant_pause: {
    title: "Pause trading", detail: "Simulated trading stops placing orders",
    consequence: "Trading strategies stop placing orders until you resume them. Open positions are left as they are.",
    confirm: "Pause trading", danger: true, done: "Trading paused",
  },
  quant_kill: {
    title: "Stop trading now", detail: "Halts every strategy immediately",
    consequence: "Every trading strategy is halted immediately. Use this when something is wrong, not for a routine pause.",
    confirm: "Stop trading", danger: true, done: "Trading stopped",
  },
  quant_resume: {
    title: "Resume trading", detail: "Lifts a pause or stop",
    consequence: "Trading strategies may place simulated orders again.",
    confirm: "Resume trading", danger: false, done: "Trading resumed",
  },
  skills_pause: {
    title: "Pause all skills", detail: "Stops automated skills in this workspace",
    consequence: "Every automated skill in this workspace stops running. The server has no matching resume action; skills are switched back on one by one.",
    confirm: "Pause skills", danger: true, done: "Skills paused",
  },
};

function Emergency({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const { api, confirmSensitive, demo } = useTri();
  const toast = useToast();
  const audit = useResource(`audit:${workspaceId}`, (signal) => api.auditLogs(workspaceId, { signal }));
  const state = useResource(`emergency-state:${workspaceId}`, (signal) => api.emergencyState(workspaceId, { signal }));
  const pause = useResource(`pause-state:${workspaceId}`, (signal) => api.pauseState(workspaceId, { signal }));
  const [control, setControl] = useState<Control | null>(null);
  /**
   * The server's own answer is the first read-back. When it does not state the result, the audit log is read again:
   * a matching pause or resume written there in the last few minutes is the server's record that it happened.
   */
  const workspaceControl = async (halted: boolean, reason: string): Promise<"confirmed" | "mismatch" | "recorded" | "unknown"> => {
    const sentAt = Date.now();
    const direct = readBackControl((await api.emergencyWorkspace(workspaceId, halted, reason)).control, halted);
    if (direct !== "unknown") return direct;
    try {
      const record = lastRecordedControl((await api.auditLogs(workspaceId)).logs);
      if (record && record.halted === halted && Math.abs(Date.parse(record.at) - sentAt) < 5 * 60_000) return "recorded";
    } catch { /* the log could not be read: the outcome stays unknown */ }
    return "unknown";
  };
  const act = useAction(async (which: Control, reason: string): Promise<"confirmed" | "mismatch" | "recorded" | "unknown"> => {
    if (which === "workspace_halt") return workspaceControl(true, reason);
    if (which === "workspace_resume") return workspaceControl(false, reason);
    if (which === "quant_pause") await api.quantEmergency(workspaceId, "pause", reason);
    else if (which === "quant_kill") await api.quantEmergency(workspaceId, "kill", reason);
    else if (which === "quant_resume") await api.quantEmergency(workspaceId, "resume", reason);
    else await api.skillsEmergencyPause(workspaceId, reason);
    // Trading and skills pauses read back now (BT-07): confirm from the server's own state.
    try {
      const now = await api.pauseState(workspaceId);
      if (which === "quant_resume") return now.trading.halts.length === 0 ? "confirmed" : "mismatch";
      if (which === "skills_pause") return now.skills.pausedCount > 0 ? "confirmed" : "mismatch";
      return now.trading.halts.length > 0 ? "confirmed" : "mismatch";
    } catch { return "unknown"; }
  });

  const ask = async (which: Control) => {
    // Resuming puts things back in motion, so it needs proof of identity; stopping must never be slowed down.
    if (!CONTROLS[which].danger) {
      const proof = reauthAllows(await confirmSensitive(tr("Confirm it is you to resume")), demo);
      if (proof === "stop") return;
      if (proof === "needs_lock") {
        toast.show({ message: tr("Set a screen lock on this phone first. Resuming needs proof that it is you."), symbol: "lock" });
        return;
      }
    }
    act.reset();
    setControl(which);
  };
  const send = async (reason: string) => {
    if (!control) return;
    const outcome = await act.run(control, reason);
    if (!outcome) return;
    // Only a state the server itself reports counts as done; otherwise say what is and is not known.
    toast.show(outcome === "confirmed"
      ? { message: `${tr(CONTROLS[control].done)} · ${tr("confirmed by the server")}`, symbol: "power" }
      : outcome === "recorded"
        ? { message: `${tr(CONTROLS[control].done)} · ${tr("recorded in the server's audit log")}`, symbol: "power" }
      : outcome === "mismatch"
        ? { message: tr("The server answered, but reports a different state. Check the audit log before relying on it."), symbol: "exclamationmark.triangle" }
        : { message: tr("Accepted by the server. This app cannot yet read back whether it is in force."), symbol: "exclamationmark.triangle" });
    setControl(null);
    invalidate(`audit:${workspaceId}`);
    invalidate(`emergency-state:${workspaceId}`);
    invalidate(`pause-state:${workspaceId}`);
    invalidate(`quant:${workspaceId}`);
  };
  const row = (which: Control, last?: boolean) => (
    <Row key={which} title={CONTROLS[which].title} detail={CONTROLS[which].detail} last={last} onPress={() => void ask(which)} />
  );
  const chosen = control ? CONTROLS[control] : null;

  return (
    <>
      <Screen refreshing={audit.refreshing} onRefresh={audit.refresh}>
        <T variant="display">Stop first, decide after</T>
        <T variant="caption" className="mt-inline">{tr("These act on {name} as soon as the server confirms. Each one asks for a reason, which is kept in the audit log.", { name: workspaceName })}</T>

        <Section title="Current pause state" note="Live read-back from the server (GET /v1/controls/emergency). A scope never paused says so; it is not dressed up as a recorded resume.">
          <Loadable resource={state} rows={2}>
            {({ controls }) => (
              <Group>
                {controls.map((control, index) => (
                  <Row
                    key={`${control.scopeType}:${control.scopeId}`}
                    title={humanize(control.scopeType)}
                    detail={control.updatedAt ? tr("Set {when} by {who}", { when: dateTime(control.updatedAt), who: control.updatedBy ?? "" }) : "Never paused on the server"}
                    status={control.halted ? "paused" : "running"} tone={control.halted ? "bad" : "good"}
                    last={index === controls.length - 1}
                  />
                ))}
              </Group>
            )}
          </Loadable>
        </Section>

        <Section title="Trading and skills" note="Live read-back from the server (GET /v1/controls/pause-state). Paper trading only.">
          <Loadable resource={pause} rows={2}>
            {({ trading, skills }) => (
              <Group>
                <Row
                  title="Trading" detail={tr("Mode {mode}", { mode: humanize(trading.mode) })}
                  status={trading.halts.length > 0 ? "paused" : "running"} tone={trading.halts.length > 0 ? "bad" : "good"}
                />
                <Row
                  title="Skills" detail={skills.paused.map((skill) => skill.name).join(", ") || undefined}
                  status={skills.pausedCount > 0 ? "paused" : "running"} tone={skills.pausedCount > 0 ? "bad" : "good"} last
                />
              </Group>
            )}
          </Loadable>
        </Section>

        <Section title="Last recorded state" note="The newest pause or resume in the server's audit log. A record of what was done, kept next to the live reading above.">
          <Loadable resource={audit} rows={1}>
            {({ logs }) => {
              const record = lastRecordedControl(logs);
              return !record ? (
                <EmptyLine text="No pause or resume of this workspace has been recorded." />
              ) : (
                <Group>
                  <Row
                    title={record.halted ? "This workspace was paused" : "This workspace was resumed"}
                    detail={tr("Recorded {when} by {who}", { when: dateTime(record.at), who: record.actorId })}
                    status={record.halted ? "paused" : "running"} tone={record.halted ? "bad" : "good"} last
                  />
                </Group>
              );
            }}
          </Loadable>
        </Section>

        <Section title="This workspace"><Group>{row("workspace_halt")}{row("workspace_resume", true)}</Group></Section>
        <Section title="Trading" note="Paper trading only: no real money is traded."><Group>{row("quant_pause")}{row("quant_kill")}{row("quant_resume", true)}</Group></Section>
        <Section title="Skills"><Group>{row("skills_pause", true)}</Group></Section>

        <Section title="Recent stops and resumes" note="From the server's audit log, newest first.">
          <Loadable resource={audit} rows={2}>
            {({ logs }) => {
              const relevant = logs.filter((log) => /emergency|halt|kill|pause|resume/i.test(log.action)).slice(0, 5);
              return relevant.length === 0 ? (
                <EmptyLine text="No pause, stop or resume has been recorded for this workspace." />
              ) : (
                <Group>
                  {relevant.map((log, index) => (
                    <Row key={log.id} title={humanize(log.action)} detail={`${log.actorId} · ${dateTime(log.createdAt)}`} status={log.outcome} last={index === relevant.length - 1} />
                  ))}
                </Group>
              );
            }}
          </Loadable>
        </Section>
      </Screen>
      <ConfirmSheet
        visible={control !== null}
        title={chosen ? `${tr(chosen.title)}?` : ""}
        consequence={chosen?.consequence ?? ""}
        confirmLabel={chosen?.confirm ?? ""}
        danger={chosen?.danger}
        reasonLabel="Reason (kept in the audit log)"
        busy={act.busy} error={act.error}
        onConfirm={(reason) => void send(reason)}
        onClose={() => setControl(null)}
      />
    </>
  );
}

export default function EmergencyScreen() {
  return <Scoped>{(workspaceId, workspaceName) => <Emergency workspaceId={workspaceId} workspaceName={workspaceName} />}</Scoped>;
}
