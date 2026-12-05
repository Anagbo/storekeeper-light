// Sign-in screens 74 to 78 (sign-in mock, 30 Nov 2026): what happens after a successful sign-in, PIN
// recovery, PIN change or Connect my shop. Selling never waits for any of it.
// - The open shop is one of the session's shops: its sync engine runs now (push, then pull).
// - Otherwise this phone does not have the shop yet (a new phone, a salesperson): every session shop
//   that is not on the phone is joined (joinShop pulls it in) and the first one is opened. When the
//   local shop is empty (zero records of any kind, deleted ones counted; report of 5 Dec 2026) it is
//   removed silently once the server shop is open, whatever the setup flag. A local-only shop with
//   any record is kept beside it, parked (wiring 90, 91), never deleted. The shop opened is the one used last on this phone (wiring 85), else the first.
// Opening another shop remounts the app (App.jsx keys PosApp by the shop generation); the screen it
// should start on is handed over with setStartRoute / takeStartRoute.
import { appDb } from "../db/appDb.js";
import { countLocalRecords } from "../db/localRecords.js";
import { getShopState } from "../db/shopState.js";
import { shopAccount } from "../db/shopAccounts.js";
import { deleteShop, lastUsedShop, openShop, parkShop } from "../db/shops.js";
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

// 74 to 78: the temporary PIN just typed on Sign in, held in this variable only until Choose your own
// PIN has used it. Never in route params, storage or logs. The tab keeps only a flag (no PIN) that a
// PIN change was under way, so that after a reload the app can ask for a new sign-in.
const PIN_PENDING_KEY = "storekeeper.pinChangePending";
let temporaryPin = "";

function pendingFlag(action) {
  try {
    return action(globalThis.sessionStorage);
  } catch {
    return null; // No tab storage here: after a reload the app simply opens on Home.
  }
}

export function holdTemporaryPin(pin) {
  temporaryPin = typeof pin === "string" ? pin : "";
  if (temporaryPin) pendingFlag((storage) => storage.setItem(PIN_PENDING_KEY, "1"));
}

export function heldTemporaryPin() {
  return temporaryPin;
}

export function dropTemporaryPin() {
  temporaryPin = "";
  pendingFlag((storage) => storage.removeItem(PIN_PENDING_KEY));
}

// True after a reload in the middle of a PIN change: the flag is there, the PIN is gone.
export function pinChangeInterrupted() {
  return !temporaryPin && pendingFlag((storage) => storage.getItem(PIN_PENDING_KEY)) === "1";
}

// Returns { joined, opened, replaced, parked (shop ids or null), sync: Promise | null }.
// `next` is the route to start on when the app remounts on a joined shop.
export async function afterSignIn(reply, {
  next = null,
  join = joinShop,
  open = openShop,
  remove = deleteShop,
  countRecords = countLocalRecords,
  startSync = startShopSync,
  lastUsed = lastUsedShop,
  park = parkShop,
  isLocalOnly = (shopId) => !shopAccount(shopId)
} = {}) {
  const shopIds = Array.isArray(reply?.shopIds) ? reply.shopIds : [];
  const current = getShopState().shopId;
  if (current && shopIds.includes(current)) {
    const sync = startSync(current).run("signIn");
    return { joined: [], opened: null, replaced: null, sync };
  }
  if (!shopIds.length) return { joined: [], opened: null, replaced: null, sync: null };
  // Counted before anything is joined or opened: the local shop as it stands now.
  const empty = current ? !(await countRecords(current)).hasRecords : false;
  const joined = [];
  for (const shopId of shopIds) {
    if (await appDb.shops.get(shopId)) continue;
    await join(shopId, { open: false });
    joined.push(shopId);
  }
  // Wiring 85: the shop used last on this phone, not the first in the list.
  const target = await lastUsed(shopIds);
  setStartRoute(next);
  await open(target);
  let replaced = null;
  let parked = null;
  if (empty && current && current !== target) {
    await remove(current);
    replaced = current;
  } else if (current && current !== target && isLocalOnly(current)) {
    // Wiring 90, 91: a local-only shop with records is kept, parked (never opened by start-up or synced).
    await park(current);
    parked = current;
  }
  return { joined, opened: target, replaced, parked, sync: null };
}
