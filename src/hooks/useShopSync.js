import { useEffect, useState, useSyncExternalStore } from "react";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { startShopSync } from "../sync/engine.js";

// Client sync 2, step 3: starts the sync engine of the open shop (src/sync/engine.js: app start,
// batched saves, connection and visibility changes, sign-in) and follows its run state. The engine outlives a
// remount; opening another shop stops it and starts that shop's one.
const shopIdOf = () => getShopState().shopId;

export function useShopSync() {
  const shopId = useSyncExternalStore(subscribeShop, shopIdOf);
  const [status, setStatus] = useState({ running: false });
  useEffect(() => {
    if (!shopId) return undefined;
    const engine = startShopSync(shopId);
    setStatus(engine.getStatus());
    return engine.subscribe(setStatus);
  }, [shopId]);
  return status;
}
