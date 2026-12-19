import { randomUUID } from "node:crypto";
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

/**
 * Prompt 03 Sections 13–15 & 61: TRI Voice Session & Interruption State Machine.
 * Uses the exact same JarvisCommandRouter (no separate voice brain) and strictly
 * separates `interruptAudioPlayback` from `cancelOperation`.
 */
export class VoiceSessionService {
  private readonly sessions = new Map<string, VoiceSession>();
  private readonly workspaces: WorkspaceService;
  private readonly jarvis: JarvisCommandRouter;
  private readonly nexus: NexusOrchestrator | undefined;

  public constructor(
    workspaces: WorkspaceService,
    jarvis: JarvisCommandRouter,
    nexus?: NexusOrchestrator,
  ) {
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
    this.sessions.set(session.sessionId, session);
    return { ...session };
  }

  public async submitUtterance(params: {
    sessionId: string;
    actorUserId: string;
    transcript: string;
    backgroundOperationId?: string;
    now?: Date;
  }): Promise<{ session: VoiceSession; commandResult: JarvisCommandResult }> {
    const session = this.requireOwnedSession(params.sessionId, params.actorUserId);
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

    return { session: { ...session }, commandResult };
  }

  /**
   * Stops audio playback WITHOUT cancelling or corrupting an active background operation.
   */
  public interruptAudioPlayback(params: {
    sessionId: string;
    actorUserId: string;
    now?: Date;
  }): VoiceSession {
    const session = this.requireOwnedSession(params.sessionId, params.actorUserId);
    session.audioState = "interrupted";
    session.updatedAt = (params.now ?? new Date()).toISOString();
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
    const session = this.requireOwnedSession(params.sessionId, params.actorUserId);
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
    return { ...session };
  }

  public getSession(sessionId: string, actorUserId: string): VoiceSession {
    return { ...this.requireOwnedSession(sessionId, actorUserId) };
  }

  private requireOwnedSession(sessionId: string, actorUserId: string): VoiceSession {
    const session = this.sessions.get(sessionId);
    if (!session || session.ownerUserId !== actorUserId) {
      throw new NotFoundError(`Voice session not found: ${sessionId}`);
    }
    return session;
  }
}
