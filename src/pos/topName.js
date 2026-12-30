import { useEffect, useSyncExternalStore } from "react";

// The name at the top left while a screen shows more than the open shop (All shops): only for the owner who may only
// look (rules_global.view_only_owner). null: the open shop's name, as for everybody else.
let topName = null;
const listeners = new Set();
function set(name) {
  topName = name;
  for (const listener of listeners) listener();
}
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useTopName = () => useSyncExternalStore(subscribe, () => topName);

// The screen's own name for the top, until it closes or gives null.
export function useSetTopName(name) {
  useEffect(() => {
    set(name);
    return () => set(null);
  }, [name]);
}
