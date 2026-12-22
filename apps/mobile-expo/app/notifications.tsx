import { useEffect, useMemo, useState } from "react";
import { Platform, Switch, View } from "react-native";

import { ActionButton, EmptyLine, Group, IconButton, Loadable, Pill, Row, Scoped, Screen, Section, T, Unavailable, WatchPanel } from "@/components/tri";
import { useToast } from "@/components/ui/Toast";
import { useNotificationPermission } from "@/lib/os/notifications";
import { useThemeColors } from "@/lib/theme";
import { parseEventStream } from "@/lib/tri/events";
import { dateTime, humanize } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import { setAlertSettings, useAlertSettings } from "@/lib/tri/phoneAlerts";
import { hourLabel, inQuietHours, stepHour } from "@/lib/tri/quietHours";
import { loadVoices, speak, speechPlaybackAvailable, stopSpeaking } from "@/lib/tri/tts";
import { VOICE_SAMPLE } from "@/lib/tri/voice";
import { type PhoneVoice, type VoicePace, type VoiceTone, voiceLabel } from "@/lib/tri/voicePick";
import { SegmentedControl } from "@/components/native";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";
import { useWatch } from "@/lib/tri/WatchProvider";

const onPhone = Platform.OS === "ios" || Platform.OS === "android";

/** One hour, moved an hour at a time. Each button is a full-size target and says which way it moves. */
function HourStepper({ label, hour, onChange, last }: { label: string; hour: number; onChange: (hour: number) => void; last?: boolean }) {
  return (
    <View className={`min-h-[64px] flex-row items-center gap-stack px-inset py-stack ${last ? "" : "border-b-hairline border-border"}`}>
      <T variant="label" className="flex-1">{label}</T>
      <IconButton icon="minus" label={`${tr(label)}: ${tr("one hour earlier")}`} tone="surface" onPress={() => onChange(stepHour(hour, -1))} />
      <T variant="heading" className="min-w-[64px] text-center" style={{ fontVariant: ["tabular-nums"] }} accessibilityLabel={`${tr(label)} ${hourLabel(hour)}`}>{hourLabel(hour)}</T>
      <IconButton icon="plus" label={`${tr(label)}: ${tr("one hour later")}`} tone="surface" onPress={() => onChange(stepHour(hour, 1))} />
    </View>
  );
}

function Notifications({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const { testCall } = useWatch();
  const colors = useThemeColors();
  const toast = useToast();
  const settings = useAlertSettings();
  const permission = useNotificationPermission();
  const tokens = useResource("push-tokens", (signal) => api.pushTokens({ signal }));
  const push = useResource("push-status", (signal) => api.pushStatus({ signal }));
  const stream = useResource(`events:${workspaceId}`, (signal) => api.eventSnapshot(workspaceId, { signal }));
  const alerts = useMemo(
    () => (stream.data ? parseEventStream(stream.data).filter((e) => /approval|emergency|alert|failed|blocked/i.test(e.eventType)).reverse() : []),
    [stream.data],
  );
  const [voices, setVoices] = useState<PhoneVoice[]>([]);
  useEffect(() => { let live = true; void loadVoices().then((list) => { if (live) setVoices(list.slice(0, 6)); }); return () => { live = false; }; }, []);
  const [playing, setPlaying] = useState(false);
  // Every voice control plays the sample at once, so a change is heard the moment it is made.
  const hear = (patch: Parameters<typeof setAlertSettings>[0] = {}) => {
    setAlertSettings(patch);
    stopSpeaking();
    setPlaying(speak(tr(VOICE_SAMPLE), "en", { onDone: () => setPlaying(false), onError: () => setPlaying(false) }));
  };
  const hush = () => { stopSpeaking(); setPlaying(false); };
  useEffect(() => stopSpeaking, []);
  const on = settings.enabled && permission.allowed;
  const quietNow = inQuietHours(new Date().getHours(), settings.quietStart, settings.quietEnd);

  const turnOn = async () => {
    // This screen is the explanation; the phone's own prompt is where the owner chooses.
    const allowed = permission.allowed || (await permission.ask());
    setAlertSettings({ enabled: allowed });
    toast.show(allowed ? { message: tr("Alerts are on"), symbol: "bell" } : { message: tr("Alerts stay off. You can allow them in the phone's settings."), symbol: "bell" });
  };

  return (
    <Screen refreshing={stream.refreshing} onRefresh={() => { tokens.refresh(); stream.refresh(); }}>
      <T variant="display" accessibilityRole="header">Alerts</T>
      <T variant="caption" className="mt-inline">What APEX has noticed, and when this phone may light up for it.</T>

      <View className="mt-group"><WatchPanel /></View>

      <Section title="Alerts on this phone" note="An alert only says that TRI needs you. The detail is never shown on the lock screen; you read it here after unlocking.">
        {!onPhone ? (
          <EmptyLine text="Phone alerts are turned on from TRI on your phone." />
        ) : on ? (
          <Group>
            <Row title="Alerts are on" detail={quietNow ? "Quiet hours are in force now: only urgent alerts come through." : "A decision waiting for you or something urgent will light this phone up."} status="active" last />
          </Group>
        ) : permission.state === "denied" ? (
          <Group>
            <Row title="Alerts are blocked for TRI" detail="They were refused on this phone. Only the phone's settings can allow them again." status="blocked" last />
          </Group>
        ) : (
          <Group>
            <Row title="Alerts are off" detail="TRI can light this phone up when a decision is waiting for you or something urgent happens. Nothing else is ever sent." last />
          </Group>
        )}
        {onPhone ? (
          on ? <ActionButton label="Turn off alerts" kind="quiet" className="mt-item" onPress={() => setAlertSettings({ enabled: false })} />
            : permission.state === "denied" ? <ActionButton label="Open phone settings" kind="quiet" className="mt-item" onPress={() => void permission.openSettings()} />
            : <ActionButton label="Turn on alerts" icon="bell" className="mt-item" onPress={() => void turnOn()} />
        ) : null}
      </Section>

      <Section title="Quiet hours" note="During these hours only urgent alerts come through. Everything else waits inside the app.">
        <Group>
          <HourStepper label="Quiet from" hour={settings.quietStart} onChange={(quietStart) => setAlertSettings({ quietStart })} />
          <HourStepper label="Quiet until" hour={settings.quietEnd} onChange={(quietEnd) => setAlertSettings({ quietEnd })} last />
        </Group>
        <T variant="caption" className="mt-stack">
          {settings.quietStart === settings.quietEnd ? tr("No quiet hours: both times are the same.") : tr("The TRI server keeps its own quiet hours, 20:00 to 06:00. These apply to this phone only.")}
        </T>
      </Section>

      <Section title="What can light the phone up">
        <Group>
          <Row title="Urgent" detail="The workspace was paused, the connection to the server was lost, or APEX reports a critical alert. Comes through at any hour." tone="bad" status="Breaks through quiet hours" />
          <Row title="Needs you" detail="A decision is waiting or about to expire, or a message to APEX may not have arrived." tone="accent" status="Waits during quiet hours" />
          <Row title="Notes" detail="Everything else APEX notices stays inside the app and never lights the phone up." last />
        </Group>
      </Section>

      <Section title="APEX speaks up" note="While TRI is open. Quiet hours apply: only urgent things interrupt you then.">
        <Group>
          {speechPlaybackAvailable ? (
            <View className="min-h-[64px] flex-row items-center gap-item border-b-hairline border-border px-inset py-item">
              <View className="flex-1">
                <T variant="label">Talk to me when something needs me</T>
                <T variant="caption" className="mt-[2px]">APEX says aloud what needs you and what it proposes, in this phone's own voice. People near you can hear it.</T>
              </View>
              <Switch
                accessibilityLabel={tr("Talk to me when something needs me")} value={settings.speakUp}
                onValueChange={(speakUp) => setAlertSettings({ speakUp })} trackColor={{ true: colors.primary, false: colors.secondary }} thumbColor={colors.foreground}
              />
            </View>
          ) : null}
          <View className="min-h-[64px] flex-row items-center gap-item px-inset py-item">
            <View className="flex-1">
              <T variant="label">Take over the screen, like a call</T>
              <T variant="caption" className="mt-[2px]">Something new that needs you fills the screen until you open it or put it aside.</T>
            </View>
            <Switch
              accessibilityLabel={tr("Take over the screen, like a call")} value={settings.callScreen}
              onValueChange={(callScreen) => setAlertSettings({ callScreen })} trackColor={{ true: colors.primary, false: colors.secondary }} thumbColor={colors.foreground}
            />
          </View>
        </Group>
        <ActionButton label="Try it now" kind="quiet" className="mt-item" onPress={testCall} />
        <T variant="caption" className="mt-stack">With alerts on, this phone also reminds you half an hour before a waiting decision runs out, even when TRI is closed.</T>
      </Section>

      {speechPlaybackAvailable ? (
        <Section title="APEX's voice" note="Change anything here and you hear it straight away. The sample is an example, not a real alert.">
          <ActionButton label={playing ? "Stop" : "Hear APEX"} icon={playing ? undefined : "mic"} kind={playing ? "quiet" : "primary"} onPress={() => (playing ? hush() : hear())} />
          <T variant="caption" className="mb-inline mt-inset font-semi text-foreground">Pace</T>
          <SegmentedControl<VoicePace>
            options={[{ label: tr("Slower"), value: "slow" }, { label: tr("Natural"), value: "natural" }, { label: tr("Faster"), value: "fast" }]}
            value={settings.voicePace} onChange={(voicePace) => hear({ voicePace })}
          />
          <T variant="caption" className="mb-inline mt-inset font-semi text-foreground">Tone</T>
          <SegmentedControl<VoiceTone>
            options={[{ label: tr("Deeper"), value: "low" }, { label: tr("Natural"), value: "natural" }, { label: tr("Brighter"), value: "bright" }]}
            value={settings.voiceTone} onChange={(voiceTone) => hear({ voiceTone })}
          />
          <T variant="caption" className="mb-inline mt-inset font-semi text-foreground">Voice</T>
          <Group>
            <Row title="Best available" detail="TRI picks the most natural voice this phone has." status={settings.voiceId === null ? "In use" : undefined} tone="accent" last={voices.length === 0} onPress={() => hear({ voiceId: null })} />
            {voices.map((v, index) => (
              <Row key={v.identifier} title={voiceLabel(v)} detail={v.language} status={settings.voiceId === v.identifier ? "In use" : undefined} tone="accent" last={index === voices.length - 1} onPress={() => hear({ voiceId: v.identifier })} />
            ))}
          </Group>
          <T variant="caption" className="mt-stack">These are the voices already on this phone, most natural first. For a warmer one, add a higher-quality English voice in the phone's text-to-speech settings; it appears here afterwards.</T>
        </Section>
      ) : null}

      {speechPlaybackAvailable ? (
        <Section title="Briefing aloud">
          <Group>
            <View className="min-h-[64px] flex-row items-center gap-item px-inset py-item">
              <View className="flex-1">
                <T variant="label">Read the briefing aloud when TRI opens</T>
                <T variant="caption" className="mt-[2px]">Spoken once, in this phone's own voice. Nothing is sent anywhere to do it.</T>
              </View>
              <Switch
                accessibilityLabel={tr("Read the briefing aloud when TRI opens")}
                value={settings.speakBriefing}
                onValueChange={(speakBriefing) => setAlertSettings({ speakBriefing })}
                trackColor={{ true: colors.primary, false: colors.secondary }}
                thumbColor={colors.foreground}
              />
            </View>
          </Group>
        </Section>
      ) : null}

      <Section title="A real phone call from APEX">
        <Unavailable
          title="APEX ringing your phone"
          ticket="BT-21"
          reason="APEX can speak and take over the screen only while TRI is open. It cannot ring the phone when TRI is closed, and it cannot place a telephone call: the TRI server has no telephone service."
          next="Turn on the server's alert sending first; a telephone call needs a calling service added to the server."
        />
      </Section>

      <Section title="Alerts while TRI is closed">
        <Loadable resource={push} rows={1}>
          {(st) => (
            <Group>
              <Row title="Server sending" detail={st.note} status={humanize(st.sending)} tone="warn" />
              <Row title="Phones registered" value={String(st.registeredTokens)} last />
            </Group>
          )}
        </Loadable>
        <Unavailable
          title="Alerts sent by the server"
          ticket="BT-08"
          reason="The server reports closed-app alerts off: sending needs Firebase configuration and an encrypted token store, so nothing reaches this phone while TRI is closed yet."
          next="Add the Firebase configuration to the server and to the app, then verify delivery on a physical phone."
        />
      </Section>

      <Section title="Needed your attention" note="From the server's event log.">
        <Loadable resource={stream} rows={3}>
          {() =>
            alerts.length === 0 ? <EmptyLine text="Nothing has needed your attention in this workspace." /> : (
              <Group>
                {alerts.slice(0, 15).map((event, index, all) => (
                  <Row
                    key={event.id} title={humanize(event.eventType)}
                    detail={[typeof event.payload.actionType === "string" ? humanize(event.payload.actionType) : null, dateTime(event.occurredAt)].filter(Boolean).join(" · ")}
                    last={index === all.length - 1}
                  />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>

      <Section title="Phones registered for alerts" note="Phones the server holds an alert address for.">
        <Loadable resource={tokens} rows={1}>
          {({ pushTokens }) =>
            pushTokens.length === 0 ? <EmptyLine text="No phone is registered with the server for alerts." /> : (
              <Group>
                {pushTokens.map((token, index) => (
                  <Row key={token.id} title={tr("{platform} ending {last4}", { platform: humanize(token.platform), last4: token.tokenLast4 })} detail={token.lastSeenAt ? tr("Last seen {when}", { when: dateTime(token.lastSeenAt) }) : undefined} status={token.status} last={index === pushTokens.length - 1} />
                ))}
              </Group>
            )
          }
        </Loadable>
      </Section>
      <View className="mt-group"><Pill text={on ? "Alerts on" : "Alerts off"} tone={on ? "good" : "neutral"} /></View>
    </Screen>
  );
}

export default function NotificationsScreen() {
  return <Scoped>{(workspaceId) => <Notifications workspaceId={workspaceId} />}</Scoped>;
}
