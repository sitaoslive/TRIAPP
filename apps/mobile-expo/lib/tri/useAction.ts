import { useCallback, useRef, useState } from "react";

import { asTriError, type TriError } from "./errors";
import { createGate } from "./guards";

/** One write to the server: busy while it is in flight, and the structured error when it fails. Never retried, and never sent twice by a double tap. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TriError | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const gate = useRef(createGate());
  const run = useCallback(async (...args: A): Promise<R | null> => {
    if (!gate.current.enter()) return null;
    setBusy(true);
    setError(null);
    try {
      return await fnRef.current(...args);
    } catch (failure) {
      setError(asTriError(failure));
      return null;
    } finally {
      gate.current.leave();
      setBusy(false);
    }
  }, []);
  const reset = useCallback(() => setError(null), []);
  return { busy, error, run, reset };
}
