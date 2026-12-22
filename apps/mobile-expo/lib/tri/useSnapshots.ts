import { useCallback, useEffect, useSyncExternalStore } from "react";

import { EMPTY_STORE, parseSnapshots, rollSnapshots, type Snapshot, snapshotKey, type SnapshotStore } from "./snapshot";
import { prefs } from "./storage";

const stores = new Map<string, SnapshotStore>();
const loading = new Set<string>();
const listeners = new Set<() => void>();

/**
 * The day's readings kept on this phone for one owner and workspace, so APEX can say what moved since the last
 * day the app was open. Kept beside the saved answers and cleared with them at sign-out.
 */
export function useSnapshots(scope: string, workspaceId: string | null) {
  const key = workspaceId ? snapshotKey(scope, workspaceId) : null;
  useEffect(() => {
    if (!key || stores.has(key) || loading.has(key)) return;
    loading.add(key);
    void prefs.get(key).then((raw) => {
      loading.delete(key);
      if (!stores.has(key)) { stores.set(key, parseSnapshots(raw)); listeners.forEach((l) => l()); }
    });
  }, [key]);
  const store = useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => (key ? stores.get(key) ?? null : null), () => null,
  );
  const record = useCallback((fresh: Snapshot) => {
    if (!key) return;
    const current = stores.get(key);
    // Nothing is recorded before the saved copy has been read, or the day to compare against would be lost.
    if (!current) return;
    const next = rollSnapshots(current, fresh);
    if (next === current || JSON.stringify({ ...next.today, takenAt: 0 }) === JSON.stringify({ ...current.today, takenAt: 0 })) return;
    stores.set(key, next);
    void prefs.set(key, JSON.stringify(next));
    listeners.forEach((l) => l());
  }, [key]);
  return { store: store ?? EMPTY_STORE, loaded: store !== null, record };
}
