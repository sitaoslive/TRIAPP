import { linkHold } from "@/lib/tri/deepLinks";

/**
 * Every link that opens the app from outside passes through here first. A link to a screen the app does not have
 * goes home; a link that arrives before the owner has unlocked is kept and opened after unlock, never before.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return linkHold.arrive(path);
  } catch {
    return "/";
  }
}
