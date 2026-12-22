import { prefs } from "./storage";

export interface CacheEntry<T> { data: T; savedAt: number }

const PREFIX = "tri.cache:";
const memory = new Map<string, CacheEntry<unknown>>();
const listeners = new Set<(prefix: string) => void>();

export const cacheKey = (scope: string, key: string) => `${PREFIX}${scope}:${key}`;

export function readMemory<T>(fullKey: string): CacheEntry<T> | null {
  return (memory.get(fullKey) as CacheEntry<T> | undefined) ?? null;
}

export async function readStored<T>(fullKey: string): Promise<CacheEntry<T> | null> {
  const raw = await prefs.get(fullKey);
  if (!raw) return null;
  try {
    const entry = JSON.parse(raw) as CacheEntry<T>;
    if (typeof entry.savedAt !== "number") return null;
    memory.set(fullKey, entry);
    return entry;
  } catch {
    return null;
  }
}

/** Read-only copies of the last good answers, so the app can show them (marked stale) without a connection. */
export function writeCache<T>(fullKey: string, data: T): CacheEntry<T> {
  const entry = { data, savedAt: Date.now() };
  memory.set(fullKey, entry);
  void prefs.set(fullKey, JSON.stringify(entry));
  return entry;
}

export async function clearResourceCache(scope: string): Promise<void> {
  for (const key of [...memory.keys()]) if (key.startsWith(`${PREFIX}${scope}:`)) memory.delete(key);
  await prefs.removeByPrefix(`${PREFIX}${scope}:`);
  await prefs.removeByPrefix(`tri.apex:${scope}:`);
}

/** Remove one saved answer, in memory and on the phone. */
export function dropCache(fullKey: string): void {
  memory.delete(fullKey);
  void prefs.remove(fullKey);
}

/** After a change on the server, every screen reading a matching key fetches again. */
export function invalidate(keyPrefix: string): void {
  for (const listener of listeners) listener(keyPrefix);
}

export function onInvalidate(listener: (prefix: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
