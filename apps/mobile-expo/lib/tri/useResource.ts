import { useCallback, useEffect, useRef, useState } from "react";

import { asTriError, type TriError } from "./errors";
import { keepsSavedCopy } from "./guards";
import { cacheKey, dropCache, onInvalidate, readMemory, readStored, writeCache } from "./resourceCache";
import { useTri } from "./TriProvider";

export interface Resource<T> {
  data: T | null;
  error: TriError | null;
  /** Nothing to show yet. */
  loading: boolean;
  refreshing: boolean;
  /** The data on screen is a saved copy, because the latest request failed. */
  stale: boolean;
  savedAt: number | null;
  refresh: () => void;
  /** Fetch again without the pull-to-refresh spinner: used by APEX's own periodic check. */
  reload: () => void;
}

/**
 * One read from the server with its honest states: loading, loaded, failed, and "saved copy" when offline.
 * `key` null means the request cannot be made yet (no workspace selected).
 */
export function useResource<T>(key: string | null, fetcher: (signal: AbortSignal) => Promise<T>): Resource<T> {
  const { scope, status } = useTri();
  const fullKey = key ? cacheKey(scope, key) : null;
  const initial = fullKey ? readMemory<T>(fullKey) : null;
  const [data, setData] = useState<T | null>(initial?.data ?? null);
  const [savedAt, setSavedAt] = useState<number | null>(initial?.savedAt ?? null);
  const [error, setError] = useState<TriError | null>(null);
  const [pending, setPending] = useState(false);
  const [manual, setManual] = useState(false);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    if (!fullKey || status !== "active") return;
    const controller = new AbortController();
    let alive = true;
    let denied = false;
    const cached = readMemory<T>(fullKey);
    setData(cached?.data ?? null);
    setSavedAt(cached?.savedAt ?? null);
    setError(null);
    setPending(true);
    if (!cached) {
      void readStored<T>(fullKey).then((stored) => {
        if (alive && stored && !denied) { setData((current) => current ?? stored.data); setSavedAt((current) => current ?? stored.savedAt); }
      });
    }
    fetcherRef.current(controller.signal).then(
      (result) => {
        if (!alive) return;
        const entry = writeCache(fullKey, result);
        setData(result); setSavedAt(entry.savedAt); setError(null); setPending(false); setManual(false);
      },
      (failure) => {
        if (!alive) return;
        const triError = asTriError(failure);
        if (triError.kind === "cancelled") return;
        // Access refused, session ended or record gone: the saved copy must not stay on screen or on the phone.
        if (!keepsSavedCopy(triError.kind)) { denied = true; dropCache(fullKey); setData(null); setSavedAt(null); }
        setError(triError); setPending(false); setManual(false);
      },
    );
    return () => { alive = false; controller.abort(); };
  }, [fullKey, status, tick]);

  useEffect(() => {
    if (!key) return;
    return onInvalidate((prefix) => { if (key.startsWith(prefix)) setTick((n) => n + 1); });
  }, [key]);

  const refresh = useCallback(() => { setManual(true); setTick((n) => n + 1); }, []);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  return {
    data, error, savedAt,
    loading: data === null && pending,
    refreshing: manual && pending,
    stale: data !== null && error !== null,
    refresh, reload,
  };
}
