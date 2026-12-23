// Sign-in entry points (wiring 22 notice, 47 row; rules_global.connect_is_optional): is the open shop
// connected to an account? A shop is connected once a session named it (register, sign-in, PIN
// change or recovery). That is remembered on the device (appDb.settings), so a sign-out or an ended
// session does not bring the Connect my shop notice back: the header chip asks to sign in instead.
import { useEffect, useState, useSyncExternalStore } from "react";
import { appDb } from "../db/appDb.js";
import { formatDate } from "../lib/formatDate.js";
import { CONNECTED_SHOPS_KEY } from "../db/shopAccounts.js";
import { getShopState, subscribeShop } from "../db/shopState.js";
import { getAuthState, subscribeAuth } from "./auth.js";

export { CONNECTED_SHOPS_KEY };
// The Home notice: when it was last shown, per shop (at most once a week until connected).
export const CONNECT_NOTICE_KEY = "connectNoticeShownAt";
export const CONNECT_NOTICE_EVERY_MS = 7 * 86_400_000;

const listeners = new Set();

async function readConnected() {
  const value = (await appDb.settings.get(CONNECTED_SHOPS_KEY))?.value;
  return Array.isArray(value) ? value : [];
}

export async function rememberConnectedShops(shopIds = []) {
  const before = await readConnected();
  const next = [...new Set([...before, ...shopIds.filter((id) => typeof id === "string" && id)])];
  if (next.length === before.length) return next;
  await appDb.settings.put({ key: CONNECTED_SHOPS_KEY, value: next });
  for (const listener of listeners) listener();
  return next;
}

export async function isShopConnected(shopId, auth = getAuthState()) {
  if (!shopId) return false;
  if (auth.state === "signedIn" && auth.shopIds?.includes(shopId)) return true;
  return (await readConnected()).includes(shopId);
}

// Every session (register, sign-in, PIN change, recovery, refresh) names its shops: remember them.
subscribeAuth((auth) => {
  if (auth.state === "signedIn" && auth.shopIds?.length) {
    rememberConnectedShops(auth.shopIds).catch((error) => console.warn("Could not remember the connected shop.", error));
  }
});

const shopIdOf = () => getShopState().shopId;

// { connected, auth } for the open shop; connected is null until known. read: the device answered, or could not
// (then connected stays null): a page that waits for the answer does not wait for ever.
export function useShopConnection() {
  const shopId = useSyncExternalStore(subscribeShop, shopIdOf);
  const auth = useSyncExternalStore(subscribeAuth, getAuthState);
  const [version, setVersion] = useState(0);
  const [connected, setConnected] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const bump = () => setVersion((count) => count + 1);
    listeners.add(bump);
    return () => listeners.delete(bump);
  }, []);
  useEffect(() => {
    let live = true;
    isShopConnected(shopId, auth)
      .then((value) => { if (live) setConnected(value); })
      .catch((error) => {
        console.warn("Could not read whether the shop is connected.", error);
        if (live) setFailed(true);
      });
    return () => { live = false; };
  }, [shopId, auth, version]);
  return { connected, auth, shopId, read: connected !== null || failed };
}

// Whether the Home notice shows now: after the first sale, at most once a week (it stays for the
// rest of the day it was shown), never once connected. Records the day it is shown.
export async function connectNoticeDue({ shopId, hasSale, connected, now = Date.now() }) {
  if (!shopId || !hasSale || connected) return false;
  const key = `${CONNECT_NOTICE_KEY}:${shopId}`;
  const shownAt = (await appDb.settings.get(key))?.value;
  if (Number.isFinite(shownAt)) {
    if (formatDate(shownAt) === formatDate(now)) return true;
    if (now - shownAt < CONNECT_NOTICE_EVERY_MS) return false;
  }
  await appDb.settings.put({ key, value: now });
  return true;
}
