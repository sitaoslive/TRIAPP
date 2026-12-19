import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError } from "../../errors/app-error.js";
import type { JarvisCommandResult, JarvisCommandRouter } from "../jarvis/command-router.js";
import type { NexusOrchestrator } from "../nexus/nexus-orchestrator.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";

export type VoiceAudioState = "idle" | "speaking" | "interrupted";
export type VoiceOperationState = "idle" | "running" | "completed" | "cancelled";

export interface VoiceSession {
  sessionId: string;
  workspaceId: string;
  ownerUserId: string;
  language: "es" | "en";
  audioState: VoiceAudioState;
  operationState: VoiceOperationState;
  activeOperationId: string | null;
  lastResult: JarvisCommandResult | null;
  turnCount: number;
  createdAt: string;
  updatedAt: string;
}

type VoiceSessionRow = {
  session_id: string;
  workspace_id: string;
  owner_user_id: string;
  language: "es" | "en";
  audio_state: VoiceAudioState;
  operation_state: VoiceOperationState;
  active_operation_id: string | null;
  last_result_json: string | null;
  turn_count: number;
  created_at: string;
  updated_at: string;
};

function rowToSession(row: VoiceSessionRow): VoiceSession {
  return {
    sessionId: row.session_id,
    workspaceId: row.workspace_id,
    ownerUserId: row.owner_user_id,
    language: row.language,
    audioState: row.audio_state,
    operationState: row.operation_state,
    activeOperationId: row.active_operation_id,
    lastResult: row.last_result_json
      ? (JSON.parse(row.last_result_json) as JarvisCommandResult)
      : null,
    turnCount: Number(row.turn_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * APEX OMNI 12.0 Section 23: Durable Multi-Instance TRI Voice Session State Machine.
 * Persists all session state in `voice_sessions` (no in-memory Map state), uses the
 * exact same JarvisCommandRouter (no separate voice brain), strictly separates
 * `interruptAudioPlayback` from `cancelOperation`, and propagates cancellation to NEXUS.
 */
export class VoiceSessionService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly jarvis: JarvisCommandRouter;
  private readonly nexus: NexusOrchestrator | undefined;

  public constructor(
    db: DatabaseClient,
    workspaces: WorkspaceService,
    jarvis: JarvisCommandRouter,
    nexus?: NexusOrchestrator,
  ) {
    this.db = db;
    this.workspaces = workspaces;
    this.jarvis = jarvis;
    this.nexus = nexus;
  }

  public async startSession(params: {
    workspaceId: string;
    ownerUserId: string;
    language?: "es" | "en";
    now?: Date;
  }): Promise<VoiceSession> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.ownerUserId, "member");
    const nowIso = (params.now ?? new Date()).toISOString();
    const session: VoiceSession = {
      sessionId: randomUUID(),
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      language: params.language ?? "es",
      audioState: "idle",
      operationState: "idle",
      activeOperationId: null,
      lastResult: null,
      turnCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.db.query(
      `INSERT INTO voice_sessions (
         session_id, workspace_id, owner_user_id, language,
         audio_state, operation_state, active_operation_id, last_result_json,
         turn_count, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        session.sessionId,
        session.workspaceId,
        session.ownerUserId,
        session.language,
        session.audioState,
        session.operationState,
        session.activeOperationId,
        null,
        session.turnCount,
        session.createdAt,
        session.updatedAt,
      ],
    );
    return { ...session };
  }

  public async submitUtterance(params: {
    sessionId: string;
    actorUserId: string;
    transcript: string;
    backgroundOperationId?: string;
    now?: Date;
  }): Promise<{ session: VoiceSession; commandResult: JarvisCommandResult }> {
    const session = await this.requireOwnedSession(params.sessionId, params.actorUserId);
    const commandResult = await this.jarvis.execute({
      workspaceId: session.workspaceId,
      actorUserId: params.actorUserId,
      command: params.transcript,
    });

    session.language = commandResult.language;
    session.turnCount += 1;
    session.audioState = "speaking";
    session.lastResult = commandResult;
    if (params.backgroundOperationId) {
      session.activeOperationId = params.backgroundOperationId;
      session.operationState = "running";
    } else {
      session.operationState = commandResult.executedDeterministically ? "completed" : "idle";
    }
    session.updatedAt = (params.now ?? new Date()).toISOString();

    await this.db.query(
      `UPDATE voice_sessions
       SET language = $1,
           turn_count = $2,
           audio_state = $3,
           operation_state = $4,
           active_operation_id = $5,
           last_result_json = $6,
           updated_at = $7
       WHERE session_id = $8 AND owner_user_id = $9`,
      [
        session.language,
        session.turnCount,
        session.audioState,
        session.operationState,
        session.activeOperationId,
        JSON.stringify(commandResult),
        session.updatedAt,
        session.sessionId,
        session.ownerUserId,
      ],
    );

    return { session: { ...session }, commandResult };
  }

  /**
   * Stops audio playback WITHOUT cancelling or corrupting an active background operation.
   */
  public async interruptAudioPlayback(params: {
    sessionId: string;
    actorUserId: string;
    now?: Date;
  }): Promise<VoiceSession> {
    const session = await this.requireOwnedSession(params.sessionId, params.actorUserId);
    session.audioState = "interrupted";
    session.updatedAt = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE voice_sessions
       SET audio_state = 'interrupted', updated_at = $1
       WHERE session_id = $2 AND owner_user_id = $3`,
      [session.updatedAt, session.sessionId, session.ownerUserId],
    );
    return { ...session };
  }

  /**
   * Explicitly cancels the active operation separately from audio playback interruption
   * and propagates cancellation to the authoritative NEXUS execution job (Section 23).
   */
  public async cancelOperation(params: {
    sessionId: string;
    actorUserId: string;
    now?: Date;
  }): Promise<VoiceSession> {
    const session = await this.requireOwnedSession(params.sessionId, params.actorUserId);
    const activeJobId = session.activeOperationId;
    if (activeJobId && this.nexus) {
      await this.nexus.cancelJob({
        workspaceId: session.workspaceId,
        jobId: activeJobId,
        reason: "Cancelled via TRI voice session",
        ...(params.now ? { now: params.now } : {}),
      });
    }
    session.operationState = "cancelled";
    session.activeOperationId = null;
    session.updatedAt = (params.now ?? new Date()).toISOString();
    await this.db.query(
      `UPDATE voice_sessions
       SET operation_state = 'cancelled', active_operation_id = NULL, updated_at = $1
       WHERE session_id = $2 AND owner_user_id = $3`,
      [session.updatedAt, session.sessionId, session.ownerUserId],
    );
    return { ...session };
  }

  public async getSession(sessionId: string, actorUserId: string): Promise<VoiceSession> {
    return { ...(await this.requireOwnedSession(sessionId, actorUserId)) };
  }

  /**
   * APEX OMNI 12.0 Section 4: APEX Live Runtime Capability Negotiation & Graceful Degradation.
   * Evaluates discovered streaming STT/TTS availability, microphone permission, and measured RTT
   * to select `full_duplex_voice` -> `push_to_talk` -> `text_only` cleanly.
   */
  public negotiateLiveMode(params: {
    microphonePermissionGranted: boolean;
    streamingSttAvailable: boolean;
    streamingTtsAvailable: boolean;
    measuredRttMs: number;
    bilingualMode: "es" | "en" | "mixed";
  }): {
    selectedMode: "full_duplex_voice" | "push_to_talk" | "text_only";
    degraded: boolean;
    degradationReason: string | null;
    bilingualMode: "es" | "en" | "mixed";
    components: {
      speechCapture: "ready" | "unavailable";
      transcription: "streaming" | "batch_ptt" | "disabled";
      speechSynthesis: "streaming" | "disabled";
      turnDetection: "full_duplex" | "manual_ptt" | "text_submit";
    };
  } {
    if (!params.microphonePermissionGranted || !params.streamingSttAvailable) {
      return {
        selectedMode: "text_only",
        degraded: true,
        degradationReason: !params.microphonePermissionGranted
          ? "Microphone permission not granted; degraded safely to text_only."
          : "Streaming STT provider unavailable; degraded safely to text_only.",
        bilingualMode: params.bilingualMode,
        components: {
          speechCapture: "unavailable",
          transcription: "disabled",
          speechSynthesis: params.streamingTtsAvailable ? "streaming" : "disabled",
          turnDetection: "text_submit",
        },
      };
    }

    if (!params.streamingTtsAvailable || params.measuredRttMs > 450) {
      return {
        selectedMode: "push_to_talk",
        degraded: true,
        degradationReason: !params.streamingTtsAvailable
          ? "Streaming TTS provider unavailable; degraded to push_to_talk."
          : `Network RTT (${params.measuredRttMs}ms) exceeds full-duplex threshold (450ms); degraded to push_to_talk.`,
        bilingualMode: params.bilingualMode,
        components: {
          speechCapture: "ready",
          transcription: "batch_ptt",
          speechSynthesis: params.streamingTtsAvailable ? "streaming" : "disabled",
          turnDetection: "manual_ptt",
        },
      };
    }

    return {
      selectedMode: "full_duplex_voice",
      degraded: false,
      degradationReason: null,
      bilingualMode: params.bilingualMode,
      components: {
        speechCapture: "ready",
        transcription: "streaming",
        speechSynthesis: "streaming",
        turnDetection: "full_duplex",
      },
    };
  }

  private async requireOwnedSession(sessionId: string, actorUserId: string): Promise<VoiceSession> {
    const res = await this.db.query<VoiceSessionRow>(
      `SELECT session_id, workspace_id, owner_user_id, language,
              audio_state, operation_state, active_operation_id, last_result_json,
              turn_count, created_at, updated_at
       FROM voice_sessions
       WHERE session_id = $1 AND owner_user_id = $2`,
      [sessionId, actorUserId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Voice session not found: ${sessionId}`);
    }
    return rowToSession(row);
  }
}
