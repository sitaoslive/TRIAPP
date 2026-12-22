import { useState } from "react";

import { ActionButton, ConfirmSheet, EmptyLine, Group, Loadable, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { count, dateTime, humanize, money } from "@/lib/tri/format";
import { secureStorageAvailable } from "@/lib/tri/storage";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

const BIOMETRIC = {
  available: "Fingerprint, face or PIN",
  not_enrolled: "Not set up on this phone",
  unsupported: "Not available on this device",
} as const;

function Security({ workspaceId }: { workspaceId: string }) {
  const { api, userId, baseUrl, expiresAtMs, biometric, env, signOut, demo } = useTri();
  const posture = useResource(`posture:${workspaceId}`, (signal) => api.securityPosture(workspaceId, { signal }));
  const audit = useResource(`audit:${workspaceId}`, (signal) => api.auditLogs(workspaceId, { signal }));
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <Screen refreshing={posture.refreshing} onRefresh={() => { posture.refresh(); audit.refresh(); }}>
        <Section title="This phone" className="mt-0">
          <Group>
            <Row title="Signed in as" value={userId} />
            <Row title="Server" value={baseUrl} />
            <Row title="Environment" value={humanize(env)} />
            <Row title="Session renews by" value={dateTime(expiresAtMs)} />
            <Row title="Unlock" value={BIOMETRIC[biometric]} detail="TRI locks after a minute in the background." />
            <Row title="Sign-in kept" value={secureStorageAvailable ? "In the phone's secure storage" : "Until the app closes"} last />
          </Group>
          {demo ? (
            <T variant="caption" className="mt-item">Demo mode has no account, so there is nothing to sign out of.</T>
          ) : (
            <ActionButton label="Sign out" kind="quiet" icon="rectangle.portrait.and.arrow.right" className="mt-item" onPress={() => setLeaving(true)} />
          )}
        </Section>

        <Section title="Server safeguards">
          <Loadable resource={posture} rows={3}>
            {({ posture: p }) => (
              <Group>
                <Row title="Release blocked by critical findings" value={p.releaseBlockedByCriticalFindings ? "Yes" : "No"} />
                <Row title="Blocked or quarantined events" value={count(p.blockedOrQuarantinedEvents)} />
                <Row title="Daily spending ceiling" value={money(p.constitutionalGuards.prepaidOnlyDailyCeilingCents)} detail="Prepaid only" />
                <Row title="Audited" value={dateTime(p.auditedAt)} last />
              </Group>
            )}
          </Loadable>
        </Section>

        <Section title="Findings">
          <Loadable resource={posture} rows={2}>
            {({ posture: p }) =>
              p.findings.length === 0 ? <EmptyLine text="The latest audit reported no security finding." /> : (
                <Group>
                  {p.findings.map((finding, index) => (
                    <Row key={`${finding.category}-${index}`} title={finding.summary} detail={humanize(finding.category)} status={finding.severity} tone={/critical|high/i.test(finding.severity) ? "bad" : "warn"} last={index === p.findings.length - 1} />
                  ))}
                </Group>
              )
            }
          </Loadable>
        </Section>

        <Section title="Audit log" note="The latest actions recorded for this workspace.">
          <Loadable resource={audit} rows={3}>
            {({ logs }) =>
              logs.length === 0 ? <EmptyLine text="The audit log has no entries for this workspace yet." /> : (
                <Group>
                  {logs.slice(0, 12).map((log, index, all) => (
                    <Row key={log.id} title={humanize(log.action)} detail={`${log.actorId} · ${dateTime(log.createdAt)}`} status={log.outcome} last={index === all.length - 1} />
                  ))}
                </Group>
              )
            }
          </Loadable>
        </Section>
      </Screen>
      <ConfirmSheet
        visible={leaving}
        title="Sign out?"
        consequence="Your session ends on the server and the saved copies on this phone are removed. You will need your password to sign in again."
        confirmLabel="Sign out" danger busy={busy} error={null}
        onConfirm={() => { setBusy(true); void signOut().finally(() => { setBusy(false); setLeaving(false); }); }}
        onClose={() => setLeaving(false)}
      />
    </>
  );
}

export default function SecurityScreen() {
  return <Scoped>{(workspaceId) => <Security workspaceId={workspaceId} />}</Scoped>;
}
