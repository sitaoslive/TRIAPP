"use client";

import { useEffect, useRef, useState } from "react";
import { getActivity, getApprovals, getDecisions, getGoals, getMemories, getLearningObservations, sendTriTurn, triRequest,
  type Activity, type Approval, type Decision, type Goal, type Memory, type LearningObservation, type TriScope, type Turn } from "../lib/tri-intelligence";

interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; abort(): void;
}
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

export function TriIntelligence({ scope }: { scope: TriScope }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [language, setLanguage] = useState<"en" | "es">("en");
  const [mode, setMode] = useState<"command" | "advice">("command");
  const [consent, setConsent] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [announce, setAnnounce] = useState(false);
  const lastAnnouncements = useRef<string[]>([]);
  const announcedBaseline = useRef(false);
  const [state, setState] = useState<"idle" | "listening" | "waiting" | "speaking">("idle");
  const [error, setError] = useState("");
  const [monitorError, setMonitorError] = useState("");
  const [lastRefresh, setLastRefresh] = useState("");
  const [activity, setActivity] = useState<Activity[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [learning, setLearning] = useState<LearningObservation[]>([]);
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [memoryText, setMemoryText] = useState("");
  const [goalForm, setGoalForm] = useState({ businessObjective: "", targetOutcome: "", currentBaseline: "", successMetric: "", nextAction: "" });
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [ttsAvailable, setTtsAvailable] = useState(false);
  const [monitor, setMonitor] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const active = useRef(true);
  const pending = useRef(false);
  const recognition = useRef<Recognition | null>(null);
  const request = useRef<AbortController | null>(null);
  const speechGeneration = useRef(0);

  useEffect(() => {
    active.current = true;
    const win = window as SpeechWindow;
    setSpeechAvailable(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setTtsAvailable("speechSynthesis" in window);
    return () => {
      active.current = false;
      request.current?.abort();
      recognition.current?.abort();
      speechGeneration.current++;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (!monitor) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const results = await Promise.allSettled([
        getActivity(scope, controller.signal), getDecisions(scope, controller.signal),
        getGoals(scope, controller.signal), getApprovals(scope, controller.signal), getLearningObservations(scope, controller.signal),
      ] as const);
      if (controller.signal.aborted) return;
      if (results[0].status === "fulfilled") setActivity(results[0].value); else setActivity([]);
      if (results[1].status === "fulfilled") setDecisions(results[1].value.decisions.slice(0, 8)); else setDecisions([]);
      if (results[2].status === "fulfilled") setGoals(results[2].value.goals); else setGoals([]);
      if (results[3].status === "fulfilled") setApprovals(results[3].value.approvals); else setApprovals([]);
      if (results[4].status === "fulfilled") setLearning(results[4].value.records); else setLearning([]);
      const failed = ["activity", "decisions", "goals", "approvals", "learning"].filter((_, i) => results[i]?.status === "rejected");
      setMonitorError(failed.length ? "Unavailable: " + failed.join(", ") : "");
      setLastRefresh(new Date().toLocaleTimeString());
      timer = setTimeout(poll, 20_000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [scope.base, scope.workspaceId, scope.token, monitor, refresh]);

  useEffect(() => {
    if (!announce || !monitor) { announcedBaseline.current = false; lastAnnouncements.current = []; return; }
    if (!lastRefresh || monitorError.includes("activity")) return;
    const queued = activity.filter(event => event.type === "proactive.notification.queued");
    if (!announcedBaseline.current) {
      lastAnnouncements.current = queued.map(event => event.id);
      announcedBaseline.current = true;
      return;
    }
    if (state !== "idle" || !ttsAvailable || pending.current) return;
    const event = queued.find(item => !lastAnnouncements.current.includes(item.id));
    if (!event) return;
    lastAnnouncements.current = [...lastAnnouncements.current, event.id].slice(-100);
    const generation = ++speechGeneration.current;
    // Speak only the existence of an update, never private event payloads.
    const utterance = new SpeechSynthesisUtterance(language === "es" ? "Hay una nueva actualización en TRI." : "A new TRI activity update is available.");
    utterance.lang = language === "es" ? "es-CO" : "en-US";
    utterance.onend = utterance.onerror = () => { if (active.current && generation === speechGeneration.current) setState("idle"); };
    setState("speaking"); window.speechSynthesis.speak(utterance);
  }, [activity, announce, monitor, lastRefresh, monitorError, state, ttsAvailable, language]);

  function stopAudio() {
    speechGeneration.current++;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setState(old => old === "speaking" ? "idle" : old);
  }
  function listen() {
    const win = window as SpeechWindow;
    const Constructor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Constructor || pending.current || recognition.current) return;
    stopAudio();
    const rec = new Constructor();
    recognition.current = rec;
    rec.lang = language === "es" ? "es-CO" : "en-US";
    rec.continuous = false; rec.interimResults = false;
    rec.onresult = event => {
      if (active.current && recognition.current === rec) setInput(Array.from(event.results).map(result => result[0]?.transcript ?? "").join(" ").slice(0, 2000));
    };
    rec.onerror = () => { if (active.current && recognition.current === rec) setError("Voice recognition failed. Type your command instead."); };
    rec.onend = () => { if (recognition.current === rec) { recognition.current = null; if (active.current) setState("idle"); } };
    try { setError(""); setState("listening"); rec.start(); }
    catch { recognition.current = null; setState("idle"); setError("Microphone could not start."); }
  }
  function cancelListening() { const rec = recognition.current; recognition.current = null; rec?.abort(); setState("idle"); }

  async function send() {
    const text = input.trim();
    if (!text || pending.current || state === "listening" || (mode === "advice" && !consent)) return;
    pending.current = true; stopAudio(); setState("waiting"); setError("");
    const user: Turn = { role: "user", text, ...(mode === "advice" ? { intent: "ADVISORY_INPUT" } : {}) };
    const controller = new AbortController(); request.current = controller;
    setTurns(old => [...old, user]); setInput("");
    try {
      // Only previously explicit advisory text is passed to the provider. Never include command output,
      // workspace memories, event payloads, credentials or other automatically retrieved context.
      const history = turns.filter(t => t.intent === "ADVISORY_CONVERSATION" || t.intent === "ADVISORY_INPUT");
      const response = await sendTriTurn(scope, text, mode === "advice" ? { language, history } : undefined, controller.signal);
      if (!active.current || controller.signal.aborted) return;
      if (response.result.workspaceId !== scope.workspaceId) throw new Error("Workspace mismatch");
      setTurns(old => [...old, { role: "assistant", text: response.result.summary, intent: response.result.intent }]);
      setRefresh(n => n + 1);
      if (speak && ttsAvailable) {
        const generation = ++speechGeneration.current;
        const utterance = new SpeechSynthesisUtterance(response.result.summary);
        utterance.lang = response.result.language === "es" ? "es-CO" : "en-US";
        utterance.onend = utterance.onerror = () => { if (active.current && generation === speechGeneration.current) setState("idle"); };
        setState("speaking"); window.speechSynthesis.speak(utterance);
      } else setState("idle");
    } catch (e) {
      if (active.current && !controller.signal.aborted) { setState("idle"); setError(e instanceof Error ? e.message : "Command failed"); }
    } finally { pending.current = false; if (active.current) setConsent(false); }
  }

  async function mutate(path: string, data: object, reloadMemory = false) {
    if (pending.current || state === "listening") return;
    pending.current = true; stopAudio(); setError(""); setState("waiting");
    const controller = new AbortController(); request.current = controller;
    try {
      await triRequest(scope, path, { workspaceId: scope.workspaceId, ...data }, controller.signal);
      if (active.current && !controller.signal.aborted) {
        setRefresh(n => n + 1);
        if (path === "/v1/intelligence/goals") setGoalForm({ businessObjective: "", targetOutcome: "", currentBaseline: "", successMetric: "", nextAction: "" });
        if (path === "/v1/memory") setMemoryText("");
        if (reloadMemory) await loadMemory();
      }
    } catch (e) { if (active.current) setError(e instanceof Error ? e.message : "Action failed"); }
    finally { pending.current = false; if (active.current) setState("idle"); }
  }
  async function loadMemory() {
    try { const value = await getMemories(scope); if (active.current) setMemories(value.records); }
    catch (e) { if (active.current) setError(e instanceof Error ? e.message : "Memory unavailable"); }
  }
  const busy = state === "waiting" || state === "listening";
  return (
    <section className="tri-intelligence" aria-label="TRI Intelligence">
      <div className="tri-heading">
        <div className={`tri-orb tri-orb-${state}`} aria-hidden="true"><span /></div>
        <div><h3>TRI Intelligence</h3><p role="status">{state === "waiting" ? "Waiting for backend response" : state === "listening" ? "Microphone listening" : state === "speaking" ? "Speaking" : "Ready to receive a command"}</p></div>
      </div>
      <div className="tri-grid">
        <div className="tri-conversation">
          <div className="tri-turns" aria-label="Conversation" role="log" aria-live="polite">
            {turns.length === 0 && <p className="muted">Ask for your briefing, review system evidence or issue an authorized command.</p>}
            {turns.map((turn, i) => <article className={`tri-turn tri-turn-${turn.role}`} key={i}>
              <strong>{turn.role === "user" ? "You" : "TRI"}</strong>
              {turn.role === "assistant" && turn.intent && <small>{turn.intent.replaceAll("_", " ")}</small>}
              <p>{turn.text}</p>
            </article>)}
          </div>
          <form onSubmit={e => { e.preventDefault(); void send(); }} className="tri-compose">
            <div className="tri-controls">
              <label>Mode <select value={mode} disabled={busy} onChange={e => { setMode(e.target.value as typeof mode); setConsent(false); }}><option value="command">Execute command</option><option value="advice">Ask free AI (advice only)</option></select></label>
              <label>Voice language <select value={language} disabled={busy} onChange={e => setLanguage(e.target.value as typeof language)}><option value="en">English</option><option value="es">Español</option></select></label>
              <label><input type="checkbox" checked={speak} disabled={!ttsAvailable || busy} onChange={e => setSpeak(e.target.checked)} /> Speak replies</label>
            </div>
            {mode === "advice" && <label><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} /> Send this message and recent advisory turns to a verified-free AI provider. No tools are executed. Do not include secrets.</label>}
            <textarea aria-label="Message to TRI" rows={4} value={input} maxLength={2000} disabled={busy} onChange={e => setInput(e.target.value)} placeholder="Tell TRI what you need…" />
            <div className="tri-controls">
              <button type="submit" className="action-btn" disabled={busy || !input.trim() || (mode === "advice" && !consent)}>Send</button>
              {state === "listening" ? <button type="button" className="nav-btn" onClick={cancelListening}>Stop microphone</button> : <button type="button" className="nav-btn" disabled={!speechAvailable || busy} onClick={listen}>Dictate</button>}
              {state === "speaking" && <button type="button" className="nav-btn" onClick={stopAudio}>Stop speaking</button>}
              <button type="button" className="nav-btn" disabled={busy} onClick={() => { stopAudio(); setTurns([]); setInput(""); setConsent(false); }}>Clear conversation</button>
            </div>
            <small className="muted">Dictation uses browser speech services (which may process audio externally); review the transcript before sending. Conversation history is local to this view.</small>
            {!speechAvailable && <small>Speech recognition is unsupported in this browser; use text.</small>}
          </form>
          <div className="tri-controls">{["Morning briefing", "Which agents are working?", "Show me the evidence", "Pause all paid operations"].map(command => <button key={command} type="button" className="nav-btn" disabled={busy} onClick={() => { setMode("command"); setConsent(false); setInput(command); }}>{command}</button>)}</div>
        </div>
        <aside className="tri-monitor">
          <h3>Mission control</h3>
          <label><input type="checkbox" checked={monitor} onChange={e => setMonitor(e.target.checked)} /> Monitor workspace every 20 seconds</label>
          <label><input type="checkbox" checked={announce} disabled={!ttsAvailable} onChange={e => setAnnounce(e.target.checked)} /> Speak new activity alerts</label>
          <small>{monitor ? lastRefresh ? "Last refresh: " + lastRefresh : "Connecting…" : "Monitoring paused in this view"}</small>
          {monitorError && <p role="alert">{monitorError}</p>}
          <h4>Activity</h4>
          {activity.length ? activity.slice(0, 8).map(event => <p key={event.id}>{event.summary} <small>{new Date(event.timestamp).toLocaleString()}</small></p>) : <p className="muted">No activity displayed.</p>}
          <h4>Goals</h4>
          {goals.map(goal => <div key={goal.id}><strong>{goal.businessObjective}</strong><small>{goal.status} · {goal.progressPct}%</small><p>{goal.nextAction}</p></div>)}
          <details><summary>Create persistent goal</summary>
            <form className="tri-compose" onSubmit={e => {
              e.preventDefault();
              if (Object.values(goalForm).some(value => !value.trim())) return;
              void mutate("/v1/intelligence/goals", { ...goalForm, priority: "medium", autonomyLevel: "L1_PREPARE", dependencies: [] });
            }}>
              {([["businessObjective", "Objective"], ["targetOutcome", "Target outcome"], ["currentBaseline", "Current baseline"], ["successMetric", "Success metric"], ["nextAction", "Next action"]] as const).map(([field, label]) =>
                <label key={field}>{label}<textarea rows={2} maxLength={500} required value={goalForm[field]} onChange={e => setGoalForm(old => ({ ...old, [field]: e.target.value }))} /></label>)}
              <small>Creates a durable preparation-level goal. Does not authorize external execution.</small>
              <button type="submit" className="nav-btn" disabled={busy || Object.values(goalForm).some(value => !value.trim())}>Create goal</button>
            </form>
          </details>
          <h4>APEX decisions</h4>
          {decisions.map(decision => <p key={decision.id}><strong>{decision.kind}</strong> · {decision.title}</p>)}
          <h4>Continuous learning</h4>
          <small>Observed execution evidence only; no automatic policy or model changes.</small>
          {learning.length === 0 && <p className="muted">No trusted learning observations displayed.</p>}
          {learning.slice(0, 8).map(record => <details key={record.id}><summary>{record.outcome} · {record.observation}</summary><p>{record.lessonLearned}</p><p>{record.proposedAction}</p><small>{record.status} · {record.evidenceRef}</small></details>)}
          <h4>Pending approvals</h4>
          {approvals.map(approval => <details key={approval.id}><summary>{approval.summary}</summary><p>{approval.actionType} · {approval.targetId} · ceiling {approval.estimatedCostCents}¢</p><p>Expires: {approval.expiresAt ?? "Not supplied"}</p><p>Payload fingerprint: {approval.payloadHash ?? "Not supplied"}</p>
            <button type="button" className="nav-btn" disabled={busy} onClick={() => { if (window.confirm("Reject this exact approval request?")) void mutate("/v1/approvals/decide", { approvalId: approval.id, decision: "rejected", reason: "Rejected by owner from TRI" }); }}>Reject request</button>
            <small>Review full action details in the existing governance workflow before approval.</small>
          </details>)}
        </aside>
      </div>
      {error && <p role="alert" className="muted">{error}</p>}
      <details className="tri-memory">
        <summary>Workspace memory</summary>
        <button type="button" className="nav-btn" onClick={() => void loadMemory()}>Load saved memories</button>
        <form onSubmit={e => { e.preventDefault(); if (!memoryText.trim()) return; void mutate("/v1/memory", { category: "procedural", epistemicType: "decision", provenance: "Explicit owner entry in TRI", confidence: 1, sensitivity: "owner_private", content: memoryText.trim() }, true); }}>
          <label>Save an explicit preference or procedure<textarea rows={2} maxLength={2000} value={memoryText} onChange={e => setMemoryText(e.target.value)} /></label>
          <button type="submit" className="nav-btn" disabled={busy || !memoryText.trim()}>Save to workspace memory</button>
        </form>
        {memories?.map(memory => <div key={memory.id}><p>{memory.content}</p><small>{memory.category} · {memory.sensitivity}</small><button type="button" className="nav-btn" disabled={busy} onClick={() => { if (window.confirm("Forget this saved memory?")) void mutate("/v1/memory/forget", { memoryId: memory.id }, true); }}>Forget</button></div>)}
      </details>
    </section>
  );
}
