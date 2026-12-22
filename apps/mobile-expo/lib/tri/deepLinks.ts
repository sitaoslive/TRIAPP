import { destinations } from "./destinations";

/**
 * Links into the app. Only screens the app really has can be opened from outside, and never before the owner has
 * unlocked: a link that arrives while the app is locked, starting or signed out is kept and opened after unlock.
 */
const FIXED = new Set<string>(["/", "/apex", "/workspaces", "/studio", "/control", "/search", "/studio/new", ...destinations.map((d) => d.route)]);
const ID = "[A-Za-z0-9_-]{1,64}";
const WITH_ID = [new RegExp(`^/business/${ID}$`), new RegExp(`^/mission/${ID}$`), new RegExp(`^/prospect/${ID}$`), new RegExp(`^/studio/${ID}$`), new RegExp(`^/studio/asset/${ID}$`)];

/** The in-app route a link points at, or null when the app has no such screen. Query text and fragments are dropped. */
export function resolveLink(input: string | null | undefined): string | null {
  if (typeof input !== "string" || input.length === 0 || input.length > 512) return null;
  let path = input.trim();
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(path);
  if (scheme) {
    // tri://approvals puts the screen where a web address has its host; https://host/approvals has it in the path.
    const rest = path.slice(scheme[0].length);
    const host = scheme[1] ?? "";
    path = /^https?:/i.test(path) ? rest : `/${host}${rest}`;
  }
  path = path.split(/[?#]/)[0] ?? "";
  if (/%|\\|\.\./.test(path)) return null;
  path = `/${path}`.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
  path = path.replace(/^\/\((?:tabs)\)/, "") || "/";
  if (path === "/index") path = "/";
  if (FIXED.has(path) || WITH_ID.some((p) => p.test(path))) return path;
  return null;
}

/** Keeps at most one link until the owner is in. A newer link replaces an older one. */
export function createLinkHold() {
  let open = false;
  let held: string | null = null;
  return {
    setOpen(next: boolean): void { open = next; },
    /** Where to go right now: the screen itself when unlocked, otherwise home (which shows the lock or sign-in). */
    arrive(input: string | null | undefined): string {
      const route = resolveLink(input);
      if (!route) return "/";
      if (open) return route;
      held = route;
      return "/";
    },
    /** Called once the owner is in; returns the kept link, once. */
    take(): string | null {
      if (!open) return null;
      const route = held;
      held = null;
      return route === "/" ? null : route;
    },
    drop(): void { held = null; },
  };
}

export const linkHold = createLinkHold();
