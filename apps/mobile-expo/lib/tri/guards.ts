import type { TriErrorKind } from "./errors";

/**
 * One send at a time: a second tap while the first request is still on its way is ignored, so the same action can
 * never reach the server twice from one screen.
 */
export function createGate() {
  let inFlight = false;
  return {
    enter(): boolean {
      if (inFlight) return false;
      inFlight = true;
      return true;
    },
    leave(): void { inFlight = false; },
  };
}

/**
 * A saved copy may stay on screen (marked as out of date) only when the server could not be reached or had a
 * problem of its own. When the server refuses access, ends the session or says the record is gone, the copy is
 * removed: what the owner may no longer read must not stay visible.
 */
export function keepsSavedCopy(kind: TriErrorKind): boolean {
  return kind !== "unauthenticated" && kind !== "unauthorized" && kind !== "not_found";
}

/**
 * Proof that it is the owner, asked before approving or resuming. Without a screen lock on the phone the proof is
 * impossible, so the action is refused rather than waved through. A demonstration sends nothing, so it may go on.
 */
export function reauthAllows(result: "confirmed" | "cancelled" | "unavailable", demo: boolean): "go" | "stop" | "needs_lock" {
  if (result === "confirmed") return "go";
  if (result === "cancelled") return "stop";
  return demo ? "go" : "needs_lock";
}
