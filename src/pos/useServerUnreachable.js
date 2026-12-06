import { useShopSync } from "../hooks/useShopSync.js";
import { reachProblem } from "./serverReach.js";
import { useOnline } from "./useOnline.js";

// True while the browser is online but the last sync got no answer from the server (the same
// "unreachable" rule as serverReach.js). A label only: nothing is blocked by it. It clears when the
// engine's next run succeeds (it sets noAnswer back to false).
export function serverUnreachable(online, engineStatus = {}) {
  return reachProblem(online, engineStatus.noAnswer === true && (engineStatus.failures ?? 0) > 0) === "unreachable";
}

export function useServerUnreachable() {
  const online = useOnline();
  const engine = useShopSync();
  return serverUnreachable(online, engine);
}
