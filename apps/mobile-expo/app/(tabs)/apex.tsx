import { tr } from "@/lib/tri/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTabBarClearance } from "@/components/floating-tab-bar";
import { useToast } from "@/components/ui/Toast";
import { ActionButton, Backdrop, ContextBar, DataSheet, IconButton, Orb, ORB_LABEL, type OrbState, Pill, T, WorkspaceGate } from "@/components/tri";
import { readable } from "@/lib/layout";
import { Speech, useSpeechRecognitionEvent } from "@/lib/speech";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import {
  appendMessage, type ChatMessage, conversationKey, failureFor, needsApproval, parseConversation, searchConversation,
} from "@/lib/tri/conversation";
import { asTriError, describeError } from "@/lib/tri/errors";
import { dateTime, humanize } from "@/lib/tri/format";
import { newRequestId } from "@/lib/tri/http";
import { canAutoRetry, type HeldMessage, holdAfterFailure, holdBeforeSending, newIdempotencyKey } from "@/lib/tri/outbox";
import { invalidate } from "@/lib/tri/resourceCache";
import type { TVoiceSession } from "@/lib/tri/schemas";
import { prefs } from "@/lib/tri/storage";
import { speak, speechPlaybackAvailable, stopSpeaking } from "@/lib/tri/tts";
import { useTri } from "@/lib/tri/TriProvider";
import { useOutbox } from "@/lib/tri/useOutbox";

type Phase = "idle" | "recording" | "transcribing" | "thinking" | "speaking" | "interrupted" | "error";

const SUGGESTIONS: Record<"es" | "en", string[]> = {
  es: [
    "¿Qué es lo más importante que tengo que hacer hoy?",
    "Revisa mis negocios y dime qué está bloqueado.",
    "Muéstrame cuánto hemos vendido realmente.",
    "Enséñame qué está haciendo NEXUS.",
  ],
  en: ["What matters most today?", "Review my businesses and tell me what is blocked.", "Show me what we have really sold.", "Pause all paid operations."],
};

function Message({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  if (message.role === "owner") {
    return (
      <View className="mb-item items-end">
        <View className="max-w-[86%] rounded-card bg-card px-inset py-item">
          <T variant="body">{message.text}</T>
        </View>
        <T variant="caption" className="mt-inline">{message.viaVoice ? "Spoken · " : ""}{dateTime(message.at)}</T>
      </View>
    );
  }
  const data = message.result?.data;
  const hasEvidence = !!data && Object.keys(data).length > 0;
  return (
    <View className="mb-group">
      <T variant="caption" className="mb-stack font-semi uppercase tracking-[1.4px] text-primary">APEX</T>
      {message.failure ? (
        <View className="rounded-card border-hairline border-border px-inset py-item">
          <Pill text={message.failure.uncertain ? "Outcome unknown" : "Not sent"} tone={message.failure.uncertain ? "warn" : "bad"} />
          <T variant="label" className="mt-stack">{message.failure.title}</T>
          <T variant="caption" className="mt-inline">{message.failure.next}</T>
          {message.failure.uncertain ? (
            <T variant="caption" className="mt-inline text-foreground">
              The server may already have received this. It was not sent again automatically. Check before repeating it.
            </T>
          ) : null}
        </View>
      ) : (
        <T variant="body">{message.text}</T>
      )}
      {message.result ? (
        <View className="mt-item gap-stack">
          <View className="flex-row flex-wrap gap-item">
            <Pill text={humanize(message.result.intent.toLowerCase())} tone="neutral" />
            <Pill text={message.result.executedDeterministically ? "Answered from server records" : "Nothing was executed"} tone={message.result.executedDeterministically ? "good" : "warn"} />
          </View>
          {needsApproval(message.result.intent) ? (
            <View className="rounded-card border-hairline border-primary px-inset py-item">
              <T variant="label">This needs your explicit approval</T>
              <T variant="caption" className="mt-inline">Nothing happens until you approve the exact action in Approvals.</T>
              <ActionButton label="Open approvals" kind="quiet" className="mt-item" onPress={() => router.push("/approvals")} />
            </View>
          ) : null}
          {message.result.intent === "REQUIRES_LLM_PLANNING" ? (
            <T variant="caption">APEX could not answer this from server records alone. Planning with a model runs on the server and needs a configured provider.</T>
          ) : null}
          {hasEvidence ? (
            <Pressable accessibilityRole="button" onPress={() => setOpen((v) => !v)} className="min-h-[44px] justify-center active:opacity-60">
              <T variant="label" className="text-primary">{open ? "Hide the evidence" : "Show the evidence"}</T>
            </Pressable>
          ) : null}
          {open && data ? <DataSheet data={data} /> : null}
        </View>
      ) : null}
      <T variant="caption" className="mt-stack">{dateTime(message.at)}</T>
    </View>
  );
}

/** A message that did not get through, kept on this phone until the owner sends or deletes it. */
function Held({ message, busy, onSend, onDelete }: { message: HeldMessage; busy: boolean; onSend: () => void; onDelete: () => void }) {
  const uncertain = message.state === "uncertain";
  return (
    <View className="mb-item rounded-card border-hairline border-border bg-card px-inset py-item">
      <Pill text={uncertain ? "Outcome unknown" : "Not sent"} tone="warn" />
      <T variant="body" className="mt-stack">{message.text}</T>
      <T variant="caption" className="mt-inline">
        {uncertain
          ? canAutoRetry(message)
            ? "The answer was lost, so APEX may already have received this. Sending again uses the same repeat-safe key, so it cannot run twice."
            : "The answer was lost, so APEX may already have received this. Check before sending it again."
          : "Written without a connection and kept on this phone. It goes only when you send it."}
      </T>
      <T variant="caption" className="mt-inline">{dateTime(message.createdAt)}</T>
      <View className="mt-item flex-row gap-item">
        <ActionButton label={uncertain && !canAutoRetry(message) ? "Send again anyway" : "Send now"} kind="quiet" disabled={busy} onPress={onSend} className="flex-1" />
        <ActionButton label="Delete" kind="quiet" disabled={busy} onPress={onDelete} className="min-w-[96px]" />
      </View>
    </View>
  );
}

function Conversation({ workspaceId }: { workspaceId: string }) {
  const { api, language, reachable, scope } = useTri();
  const outbox = useOutbox();
  const toast = useToast();
  const held = outbox.messages.filter((m) => m.workspaceId === workspaceId);
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const params = useLocalSearchParams<{ talk?: string; ask?: string }>();
  const storageKey = conversationKey(scope, workspaceId);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [heard, setHeard] = useState("");
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [primer, setPrimer] = useState(false);
  const [readAloud, setReadAloud] = useState(true);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [voiceSession, setVoiceSession] = useState<TVoiceSession | null>(null);
  /** The text in the box came from the microphone and is waiting for the owner to check it. */
  const [spokenDraft, setSpokenDraft] = useState(false);

  const listRef = useRef<FlatList<ChatMessage>>(null);
  const controller = useRef<AbortController | null>(null);
  const heardRef = useRef("");
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;

  // History kept on this phone only, per account and workspace. The server now stores
  // threads (BT-05), but this screen does not use those routes yet.
  useEffect(() => {
    let alive = true;
    setLoaded(false);
    void prefs.get(storageKey).then((raw) => { if (alive) { setMessages(parseConversation(raw)); setLoaded(true); } });
    return () => { alive = false; };
  }, [storageKey]);
  useEffect(() => { if (loaded) void prefs.set(storageKey, JSON.stringify(messages)); }, [messages, loaded, storageKey]);
  useEffect(() => { setVoiceSession(null); }, [workspaceId, language]);
  useEffect(() => () => { controller.current?.abort(); stopSpeaking(); try { Speech?.ExpoSpeechRecognitionModule.abort(); } catch { /* not listening */ } }, []);

  const push = useCallback((message: Omit<ChatMessage, "id" | "at">) => {
    setMessages((list) => appendMessage(list, { ...message, id: newRequestId(), at: Date.now() }));
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const send = useCallback(
    async (textToSend: string, viaVoice: boolean, evenOffline = false, heldKey?: string) => {
      const clean = textToSend.trim();
      if (!clean || phaseRef.current === "thinking") return;
      stopSpeaking();
      // A typed command carries a repeat-safe key from its first attempt (BT-14); the
      // voice route accepts none, so spoken messages hold no key and never auto-retry.
      const idempotencyKey = viaVoice ? undefined : heldKey ?? newIdempotencyKey();
      // No connection: keep the words on this phone instead of sending into the dark. Nothing has left the phone.
      if (!evenOffline && holdBeforeSending(reachable)) {
        outbox.hold({ id: newRequestId(), workspaceId, text: clean, viaVoice, createdAt: Date.now(), state: "held", idempotencyKey });
        setDraft("");
        setSpokenDraft(false);
        setVoiceNote("No connection, so this was not sent. It is kept below; send it when the connection is back.");
        requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
        return;
      }
      push({ role: "owner", text: clean, viaVoice });
      setDraft("");
      setSpokenDraft(false);
      setPhase("thinking");
      const abort = new AbortController();
      controller.current = abort;
      try {
        let result;
        if (viaVoice) {
          let session = voiceSession;
          if (!session) {
            session = (await api.voiceStart(workspaceId, language)).session;
            setVoiceSession(session);
          }
          const outcome = await api.voiceUtterance(session.sessionId, clean, { signal: abort.signal });
          setVoiceSession(outcome.session);
          result = outcome.commandResult;
        } else {
          result = (await api.command(workspaceId, clean, { signal: abort.signal, idempotencyKey })).result;
        }
        push({
          role: "apex", text: result.summary,
          result: { intent: result.intent, language: result.language, executedDeterministically: result.executedDeterministically, data: result.data },
        });
        // The command may have changed server state (a pause, a captured idea): let every screen read it again.
        invalidate("");
        if (readAloud && viaVoice && speak(result.summary, result.language, { onDone: () => setPhase((p) => (p === "speaking" ? "idle" : p)), onError: () => setPhase("idle") })) {
          setPhase("speaking");
        } else {
          setPhase("idle");
        }
      } catch (failure) {
        const error = asTriError(failure);
        const words = describeError(error);
        push({ role: "apex", text: words.title, failure: { ...words, uncertain: failureFor(error.kind).uncertain } });
        // The answer was lost: keep the words with the key the attempt used, so a
        // resend presents the same key and the server dedups instead of running twice.
        const keep = holdAfterFailure(error.kind);
        if (keep) outbox.hold({ id: newRequestId(), workspaceId, text: clean, viaVoice, createdAt: Date.now(), state: keep, triedAt: Date.now(), idempotencyKey });
        setPhase(error.kind === "cancelled" ? "interrupted" : "error");
      } finally {
        controller.current = null;
      }
    },
    [api, workspaceId, language, voiceSession, readAloud, push, reachable, outbox],
  );

  // Speech to text runs in the phone's own speech service; only the resulting text goes to the TRI server.
  useSpeechRecognitionEvent("start", () => { heardRef.current = ""; setHeard(""); setPhase("recording"); });
  useSpeechRecognitionEvent("result", (event) => {
    const transcript = event.results[0]?.transcript ?? "";
    heardRef.current = transcript;
    setHeard(transcript);
    if (event.isFinal) setPhase("transcribing");
  });
  useSpeechRecognitionEvent("end", () => {
    if (phaseRef.current !== "recording" && phaseRef.current !== "transcribing") return;
    const said = heardRef.current.trim();
    setHeard("");
    // Speech recognition mishears: the owner reads the text and sends it; nothing goes to the server on its own.
    if (said) { setDraft(said); setSpokenDraft(true); setPhase("idle"); setVoiceNote("This is what I heard. Check it, then send it. Nothing has been sent yet."); }
    else { setPhase("idle"); setVoiceNote("I did not catch anything. Tap the microphone and try again."); }
  });
  useSpeechRecognitionEvent("error", (event) => {
    if (event.error === "aborted") { setPhase("interrupted"); return; }
    setPhase("error");
    setVoiceNote(
      event.error === "not-allowed" ? "Microphone access is off. Turn it on in the phone's settings, or type instead."
        : event.error === "no-speech" ? "I did not hear anything. Tap the microphone and try again."
        : event.error === "network" ? "Speech recognition needs a connection on this phone. You can type instead."
        : "Speech recognition stopped unexpectedly. You can type instead.",
    );
  });

  const startListening = useCallback(async () => {
    setVoiceNote(null);
    if (!Speech) { setVoiceNote("Voice input is not part of this build yet. It arrives with the next app build; typing works now."); return; }
    const module = Speech.ExpoSpeechRecognitionModule;
    try {
      if ((await prefs.get("tri.micPrimed")) !== "1") { setPrimer(true); return; }
      const permission = await module.requestPermissionsAsync();
      if (!permission.granted) { setVoiceNote("Microphone access is off. Turn it on in the phone's settings, or type instead."); return; }
      if (!module.isRecognitionAvailable()) { setVoiceNote("This phone has no speech recognition service available. You can type instead."); return; }
      stopSpeaking();
      module.start({ lang: language === "es" ? "es-ES" : "en-US", interimResults: true, continuous: false });
    } catch {
      setVoiceNote("Voice input could not start on this device. You can type instead.");
    }
  }, [language]);

  const stopListening = useCallback(() => { try { Speech?.ExpoSpeechRecognitionModule.stop(); } catch { /* already stopped */ } }, []);
  const cancelListening = useCallback(() => { try { Speech?.ExpoSpeechRecognitionModule.abort(); } catch { /* already stopped */ } heardRef.current = ""; setHeard(""); setPhase("interrupted"); }, []);

  const interrupt = useCallback(() => {
    if (phaseRef.current === "thinking") {
      controller.current?.abort();
      if (voiceSession?.activeOperationId) api.voiceCancel(voiceSession.sessionId).then((r) => setVoiceSession(r.session), () => {});
      return;
    }
    if (phaseRef.current === "speaking") {
      stopSpeaking();
      setPhase("interrupted");
      if (voiceSession) api.voiceInterrupt(voiceSession.sessionId).then((r) => setVoiceSession(r.session), () => {});
    }
  }, [api, voiceSession]);

  // Opened from "Talk to APEX": start listening once.
  useEffect(() => {
    if (params.talk !== "1" || !loaded) return;
    router.setParams({ talk: undefined });
    void startListening();
  }, [params.talk, loaded, startListening]);

  // Opened from a proposal: the question is placed in the message box. It is sent only when the owner sends it.
  useEffect(() => {
    if (typeof params.ask !== "string" || !params.ask || !loaded) return;
    setDraft(params.ask.slice(0, 2000));
    router.setParams({ ask: undefined });
  }, [params.ask, loaded]);

  const last = messages[messages.length - 1];
  const orb: OrbState =
    reachable === false ? "offline"
      : phase !== "idle" ? phase
      : voiceSession?.operationState === "running" ? "executing"
      : last?.role === "apex" && needsApproval(last.result?.intent) ? "awaiting_approval"
      : "idle";
  const shown = searching ? searchConversation(messages, query) : messages;
  const busy = phase === "thinking";
  const bottomPad = Platform.OS === "ios" ? insets.bottom + 64 : Platform.OS === "web" ? clearance : 12;

  const header = (
    <View>
      <ContextBar
        right={
          <View className="flex-row items-center">
            <IconButton icon="magnifyingglass" label="Search this conversation" onPress={() => { setSearching((v) => !v); setQuery(""); }} />
          </View>
        }
      />
      {searching ? (
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={tr("Search this conversation")}
          placeholderTextColor={colors.mutedForeground}
          autoFocus
          accessibilityLabel={tr("Search this conversation")}
          className="mb-item min-h-[44px] rounded-control bg-input px-inset font-sans text-[17px] text-foreground"
        />
      ) : null}
      <View className="items-center py-item">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr(phase === "recording" ? "Stop and review" : busy || phase === "speaking" ? "Interrupt" : "Talk to APEX")}
          onPress={phase === "recording" ? stopListening : busy || phase === "speaking" ? interrupt : startListening}
          className="active:opacity-80"
        >
          <Orb state={orb} size={messages.length === 0 ? 176 : 112} />
        </Pressable>
        <T variant="caption" className="mt-stack font-semi uppercase tracking-[1.4px]" accessibilityLiveRegion="polite">{ORB_LABEL[orb]}</T>
        {heard ? <T variant="quote" className="mt-stack text-center">{heard}</T> : null}
        {phase === "recording" ? (
          <View className="mt-item flex-row gap-item">
            <ActionButton label="Done" icon="stop" onPress={stopListening} className="min-w-[120px]" />
            <ActionButton label="Cancel" kind="quiet" onPress={cancelListening} className="min-w-[120px]" />
          </View>
        ) : null}
        {busy || phase === "speaking" ? <ActionButton label={busy ? "Cancel" : "Stop speaking"} kind="quiet" icon="stop" onPress={interrupt} className="mt-item min-w-[160px]" /> : null}
      </View>
      {primer ? (
        <View className="mb-item rounded-card bg-card px-inset py-inset">
          <T variant="heading">Talk instead of typing</T>
          <T variant="caption" className="mt-inline">
            TRI listens only while the orb shows Recording, after you tap it. Your phone turns your voice into text, and only that text is sent to your TRI server. Nothing is recorded in the background.
          </T>
          <ActionButton label="Continue" className="mt-item" onPress={async () => { await prefs.set("tri.micPrimed", "1"); setPrimer(false); void startListening(); }} />
        </View>
      ) : null}
      {voiceNote ? (
        <View className="mb-item rounded-card border-hairline border-border px-inset py-item">
          <T variant="caption" className="text-foreground">{voiceNote}</T>
        </View>
      ) : null}
      {held.length > 0 ? (
        <View className="mb-item">
          <T variant="caption" className="mb-stack font-semi uppercase tracking-[1.4px] text-foreground">Held on this phone</T>
          {held.map((m) => (
            <Held
              key={m.id} message={m} busy={busy}
              onSend={() => { outbox.remove(m.id); void send(m.text, m.viaVoice, true, m.idempotencyKey); }}
              onDelete={() => { outbox.remove(m.id); toast.show({ message: tr("Message deleted"), action: { label: tr("Undo"), onPress: () => outbox.hold(m) } }); }}
            />
          ))}
        </View>
      ) : null}
      {messages.length === 0 && loaded && held.length === 0 ? (
        <View className="mt-stack">
          <T variant="title" className="text-center">How can I help?</T>
          <T variant="caption" className="mt-inline text-center">Say it or type it in your own words. These are only examples.</T>
          <View className="mt-item gap-stack">
            {SUGGESTIONS[language].map((s) => (
              <Pressable key={s} accessibilityRole="button" onPress={() => setDraft(s)} className="min-h-[44px] justify-center rounded-control border-hairline border-border px-inset py-item active:bg-card">
                <T variant="label" className="text-muted-foreground">{s}</T>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {searching && query && shown.length === 0 ? <T variant="caption" className="text-center">Nothing in this conversation matches.</T> : null}
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View className="flex-1 bg-background">
        <Backdrop />
        <FlatList
          ref={listRef}
          data={shown}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <Message message={item} />}
          ListHeaderComponent={header}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ ...readable, paddingHorizontal: 20, paddingTop: (Platform.OS === "ios" ? 12 : insets.top + 12), paddingBottom: 24 }}
        />
        <View className="border-t-hairline border-border bg-background px-inset pt-item" style={{ paddingBottom: bottomPad }}>
          <View style={readable} className="flex-row items-end gap-stack">
            <IconButton
              icon={phase === "recording" ? "stop" : "mic"}
              label={phase === "recording" ? "Stop and review" : "Talk to APEX"}
              tone="accent"
              size={52}
              onPress={phase === "recording" ? stopListening : startListening}
            />
            <TextInput
              value={draft}
              onChangeText={(text) => { setDraft(text); if (!text.trim()) setSpokenDraft(false); }}
              placeholder="Message APEX"
              placeholderTextColor={colors.mutedForeground}
              multiline
              maxLength={2000}
              accessibilityLabel={tr("Message APEX")}
              className="max-h-[132px] min-h-[52px] flex-1 rounded-control bg-input px-inset py-item font-sans text-[17px] text-foreground"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("Send")}
              accessibilityState={{ disabled: !draft.trim() || busy }}
              disabled={!draft.trim() || busy}
              onPress={() => { setVoiceNote(null); void send(draft, spokenDraft); }}
              className="min-h-[52px] min-w-[52px] items-center justify-center rounded-control bg-secondary active:opacity-70"
              style={{ opacity: !draft.trim() || busy ? 0.4 : 1 }}
            >
              <SymbolView {...symbolProps("paperplane.fill")} size={20} tintColor={colors.foreground} />
            </Pressable>
          </View>
          <View style={readable} className="mt-stack flex-row items-center justify-between">
            <T variant="caption" className="flex-1">Turn-based voice: you speak, APEX answers. Not a live call.</T>
            {speechPlaybackAvailable ? (
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: readAloud }} onPress={() => setReadAloud((v) => !v)} className="min-h-[44px] justify-center pl-item active:opacity-60">
                <T variant="caption" className={readAloud ? "text-primary" : "text-muted-foreground"}>{readAloud ? "Reads replies aloud" : "Silent replies"}</T>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

export default function ApexScreen() {
  const insets = useSafeAreaInsets();
  const { workspace } = useTri();
  if (workspace) return <Conversation workspaceId={workspace.workspace.id} />;
  return (
    <View className="flex-1 bg-background px-margin" style={{ paddingTop: insets.top + 12 }}>
      <T variant="display">APEX</T>
      <WorkspaceGate>{() => null}</WorkspaceGate>
    </View>
  );
}
