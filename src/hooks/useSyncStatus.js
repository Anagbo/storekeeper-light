import { useEffect, useState, useSyncExternalStore } from "react";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { deriveSyncStatus, followSyncCounts } from "../sync/status.js";
import { useShopSync } from "./useShopSync.js";

// Client sync 2, step 4: { state: 'signedOut' | 'idle' | 'syncing' | 'waiting' | 'offline', pending,
// rejected, lastSyncedAt, needsRecoveryCode } for the open shop (src/sync/status.js). Data only.
// The counts are counted up in the same step as a save and read again once it commits, after a run, a
// connection change, and every 30 seconds (so "waiting" appears once the oldest row passes 20 minutes).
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
    // A save counts up at once (the chip goes grey in the same step), then is read after it commits.
    const follow = followSyncCounts((next) => {
      if (live) {
        setCounts(next);
        setNow(Date.now());
      }
    });
    const timer = setInterval(follow.read, RECHECK_MS);
    // Like the engine's interval: never the one thing that keeps a Node process (the tests) alive.
    timer?.unref?.();
    return () => {
      live = false;
      follow.stop();
      clearInterval(timer);
    };
  }, [shopId, engine.running, engine.lastSyncedAt, online]);

  return {
    ...deriveSyncStatus({ auth, online, engine, counts, now }),
    shopId,
    resendFailed: !engine.running && engine.failures > 0
  };
}
