import { useCallback, useEffect, useSyncExternalStore } from "react";

import { addHeld, type HeldMessage, outboxKey, parseOutbox, removeHeld } from "./outbox";
import { prefs } from "./storage";
import { useTri } from "./TriProvider";

const lists = new Map<string, HeldMessage[]>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
const EMPTY: HeldMessage[] = [];

function write(scope: string, next: HeldMessage[]): void {
  lists.set(scope, next);
  void prefs.set(outboxKey(scope), JSON.stringify(next));
  listeners.forEach((l) => l());
}

/** Messages kept on this phone for the signed-in owner. Cleared with everything else when they sign out. */
export function useOutbox() {
  const { scope } = useTri();
  useEffect(() => {
    if (lists.has(scope) || loading.has(scope)) return;
    loading.add(scope);
    void prefs.get(outboxKey(scope)).then((raw) => {
      loading.delete(scope);
      if (!lists.has(scope)) { lists.set(scope, parseOutbox(raw)); listeners.forEach((l) => l()); }
    });
  }, [scope]);
  const messages = useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => lists.get(scope) ?? EMPTY, () => EMPTY,
  );
  const hold = useCallback((message: HeldMessage) => write(scope, addHeld(lists.get(scope) ?? EMPTY, message)), [scope]);
  const remove = useCallback((id: string) => write(scope, removeHeld(lists.get(scope) ?? EMPTY, id)), [scope]);
  return { messages, hold, remove };
}
