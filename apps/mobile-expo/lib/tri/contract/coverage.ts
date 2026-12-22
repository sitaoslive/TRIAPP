import { actionMap } from "../actionMap";
import { serverRoutes } from "./routes";

/** Routes the server answers outside its /v1 manifest; confirmed in apps/api/src/http/server.ts of the TRIAPP repository. */
export const OUTSIDE_MANIFEST = ["GET /health/live", "GET /health/ready"];

/**
 * Calls the server classes as changes because they use POST, which this app treats as questions: they ask for an answer
 * or renew the session and are never resent automatically (only GET is retried).
 */
export const ASKED_BY_POST = ["refresh", "voiceStart", "voiceInterrupt", "voiceCancel", "voiceNegotiate", "memoryExplain", "search"];

const key = (method: string, path: string) => `${method} ${path}`;

/** The server routes one app call can reach: `:action` style segments stand for any single segment. */
export function serverMatches(method: string, path: string): string[] {
  if (!path.includes(":")) return serverRoutes.some((r) => r[1] === method && r[0] === path) ? [key(method, path)] : [];
  const pattern = new RegExp(`^${path.split("/").map((part) => (part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/")}$`);
  return serverRoutes.filter((r) => r[1] === method && pattern.test(r[0])).map((r) => key(r[1], r[0]));
}

export function moduleOf(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[0] === "v1" ? (parts[1] ?? "v1") : (parts[0] ?? "");
}

export interface ModuleCoverage { module: string; total: number; bound: number; reads: number }

/** Per server module: how many routes it has, how many are read-only, and how many this app calls. */
export function coverage(): { modules: ModuleCoverage[]; total: number; bound: number } {
  const bound = new Set(actionMap.flatMap((a) => serverMatches(a.method, a.path)));
  const byModule = new Map<string, ModuleCoverage>();
  for (const [path, method, policy] of serverRoutes) {
    const name = moduleOf(path);
    const entry = byModule.get(name) ?? { module: name, total: 0, bound: 0, reads: 0 };
    entry.total += 1;
    if (policy === "read_only") entry.reads += 1;
    if (bound.has(key(method, path))) entry.bound += 1;
    byModule.set(name, entry);
  }
  const modules = [...byModule.values()].sort((a, b) => b.total - a.total || a.module.localeCompare(b.module));
  return { modules, total: serverRoutes.length, bound: bound.size };
}
