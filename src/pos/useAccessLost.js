import { useEffect, useSyncExternalStore } from "react";
import { getAccessLost, loadAccessLost, subscribeAccessLost } from "../sync/accessLost.js";

// The kept state of screen 92 (null when none), read once per app start. It comes with the first load; the screen itself
// (AccessLost.jsx) is loaded when there is a state to show (lazyScreens.jsx).
export function useAccessLost() {
  const state = useSyncExternalStore(subscribeAccessLost, getAccessLost, getAccessLost);
  useEffect(() => { void loadAccessLost(); }, []);
  return state;
}
