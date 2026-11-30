// Sign-in screens 74 to 78 (sign-in mock, 30 Nov 2026): what happens after a successful sign-in, PIN
// recovery, PIN change or Connect my shop. Selling never waits for any of it.
// - The open shop is one of the session's shops: its sync engine runs now (push, then pull).
// - Otherwise this phone does not have the shop yet (a new phone, a salesperson): every session shop
//   that is not on the phone is joined (joinShop pulls it in) and the first one is opened. When the
//   local shop is untouched (first run: setup not finished, no records, wiring 21) it is replaced: it
//   is removed once the server shop is open. A local shop with records is kept beside it.
// Opening another shop remounts the app (App.jsx keys PosApp by the shop generation); the screen it
// should start on is handed over with setStartRoute / takeStartRoute.
import { appDb } from "../db/appDb.js";
import { shouldShowPosSetup } from "../db/preferences.js";
import { getShopState } from "../db/shopState.js";
import { deleteShop, openShop } from "../db/shops.js";
import { startShopSync } from "./engine.js";
import { joinShop } from "./join.js";

let startRoute = null;

export function setStartRoute(route) {
  startRoute = route || null;
}

// The route the app opens on after a remount (once), or null.
export function takeStartRoute() {
  const route = startRoute;
  startRoute = null;
  return route;
}

// The recovery code (76) is held in memory only, from the reply that brought it until Done. It is
// never put in route params, storage or logs.
let heldCode = "";

export function holdRecoveryCode(code) {
  heldCode = typeof code === "string" ? code : "";
}

export function heldRecoveryCode() {
  return heldCode;
}

export function dropRecoveryCode() {
  heldCode = "";
}

// Returns { joined: [shopIds], opened: shopId | null, replaced: shopId | null, sync: Promise | null }.
// `next` is the route to start on when the app remounts on a joined shop.
export async function afterSignIn(reply, {
  next = null,
  join = joinShop,
  open = openShop,
  remove = deleteShop,
  isUntouched = shouldShowPosSetup,
  startSync = startShopSync
} = {}) {
  const shopIds = Array.isArray(reply?.shopIds) ? reply.shopIds : [];
  const current = getShopState().shopId;
  if (current && shopIds.includes(current)) {
    const sync = startSync(current).run("signIn");
    return { joined: [], opened: null, replaced: null, sync };
  }
  if (!shopIds.length) return { joined: [], opened: null, replaced: null, sync: null };
  const untouched = current ? await isUntouched() : false;
  const joined = [];
  for (const shopId of shopIds) {
    if (await appDb.shops.get(shopId)) continue;
    await join(shopId, { open: false });
    joined.push(shopId);
  }
  const target = shopIds[0];
  setStartRoute(next);
  await open(target);
  let replaced = null;
  if (untouched && current && current !== target) {
    await remove(current);
    replaced = current;
  }
  return { joined, opened: target, replaced, sync: null };
}
