import { useEffect, useState, useSyncExternalStore } from "react";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { onLocalSave } from "../sync/saveSignal.js";
import { deriveSyncStatus, readSyncCounts } from "../sync/status.js";
import { useShopSync } from "./useShopSync.js";

// Client sync 2, step 4: { state: 'signedOut' | 'idle' | 'syncing' | 'waiting' | 'offline', pending,
// rejected, lastSyncedAt, needsRecoveryCode } for the open shop (src/sync/status.js). Data only.
// The counts are read again after a run, a save, a connection change, and every 30 seconds (so
// "waiting" appears once the oldest row passes 5 minutes).
const RECHECK_MS = 30_000;
const shopIdOf = () => getShopState().shopId;

function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

export function useSyncStatus() {
  const shopId = useSyncExternalStore(subscribeShop, shopIdOf);
  const auth = useSyncExternalStore(subscribeAuth, getAuthState);
  const engine = useShopSync();
  const [online, setOnline] = useState(isOnline);
  const [counts, setCounts] = useState({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const follow = () => setOnline(isOnline());
    window.addEventListener("online", follow);
    window.addEventListener("offline", follow);
    return () => {
      window.removeEventListener("online", follow);
      window.removeEventListener("offline", follow);
    };
  }, []);

  useEffect(() => {
    if (!shopId) return undefined;
    let live = true;
    const read = () => {
      readSyncCounts()
        .then((next) => {
          if (live) {
            setCounts(next);
            setNow(Date.now());
          }
        })
        .catch((error) => console.warn("The sync status could not be read.", error));
    };
    read();
    // The save signal comes inside the save's transaction: read once it has committed.
    const stopSave = onLocalSave(() => setTimeout(read, 500));
    const timer = setInterval(read, RECHECK_MS);
    // Like the engine's interval: never the one thing that keeps a Node process (the tests) alive.
    timer?.unref?.();
    return () => {
      live = false;
      stopSave();
      clearInterval(timer);
    };
  }, [shopId, engine.running, engine.lastSyncedAt, online]);

  return deriveSyncStatus({ auth, online, engine, counts, now });
}
