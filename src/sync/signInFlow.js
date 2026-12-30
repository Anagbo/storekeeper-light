// Sign-in screens 74 to 78 (sign-in mock, 30 Nov 2026): what happens after a successful sign-in, PIN
// recovery, PIN change or Connect my shop. Selling never waits for any of it.
// - The open shop is one of the session's shops: its sync engine runs now (push, then pull).
// - Otherwise this phone does not have the shop yet (a new phone, a salesperson): every session shop
//   that is not on the phone is joined (joinShop pulls it in) and the first one is opened. When the
//   local shop is empty (zero records of any kind, deleted ones counted; report of 5 Dec 2026) it is
//   removed silently once the server shop is open, whatever the setup flag. A local-only shop with
//   any record is kept beside it, never deleted: an owner is asked first (wiring 90,
//   src/sync/localRecordsQuestion.js; the server shop opens after the answer), anyone else gets it
//   parked (91). The shop opened is the one used last on this phone (wiring 85), else the first.
// Opening another shop remounts the app (App.jsx keys PosApp by the shop generation); the screen it
// should start on is handed over with setStartRoute / takeStartRoute.
import { appDb } from "../db/appDb.js";
import { countLocalRecords } from "../db/localRecords.js";
import { getShopState } from "../db/shopState.js";
import { LOADING_LIMIT_MS, LoadingLimitError, withLimit } from "../lib/loadingLimit.js";
import { shopAccount } from "../db/shopAccounts.js";
import { deleteShop, lastUsedShop, markPendingChoice, openShop, parkShop } from "../db/shops.js";
import { heldShop } from "./accessLost.js";
import { startShopSync } from "./engine.js";
import { joinShop } from "./join.js";
import { askLocalRecordsQuestion, planShopLimit } from "./localRecordsQuestion.js";
import { isOwnerSession, isViewerSession } from "./role.js";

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

// Returns { joined, opened, replaced, parked (shop ids or null), question (true when wiring 90 is
// asked and nothing is opened yet), sync: Promise | null }.
// `next` is the route to start on when the app remounts on a joined shop.
export async function afterSignIn(reply, options) {
  signIns += 1;
  try {
    return await openAfterSignIn(reply, options);
  } finally {
    signIns -= 1;
  }
}

let signIns = 0;
export const signInRunning = () => signIns > 0;

// The owner who may only look (rules_global.view_only_owner point 8) waits for one shop: viewerShops.js loads the others
// while he can already look.
const loadViewersFirst = async (shopId) => (await import("./viewerShops.js")).loadFirstShop(shopId);

async function openAfterSignIn(reply, {
  next = null,
  viewer = isViewerSession(),
  join = viewer ? loadViewersFirst : joinShop,
  open = openShop,
  remove = deleteShop,
  countRecords = countLocalRecords,
  startSync = startShopSync,
  lastUsed = lastUsedShop,
  park = parkShop,
  isLocalOnly = (shopId) => !shopAccount(shopId),
  isOwner = isOwnerSession,
  ask = askLocalRecordsQuestion,
  markPending = markPendingChoice,
  isHeld = heldShop,
  limitMs = LOADING_LIMIT_MS
} = {}) {
  const shopIds = Array.isArray(reply?.shopIds) ? reply.shopIds : [];
  const current = getShopState().shopId;
  if (current && shopIds.includes(current)) {
    const sync = startSync(current).run("signIn");
    return { joined: [], opened: null, replaced: null, sync };
  }
  if (!shopIds.length) return { joined: [], opened: null, replaced: null, sync: null };
  // Counted before anything is joined or opened: the local shop as it stands now.
  const counts = current ? await countRecords(current) : null;
  // Wiring 92: a shop with held records is never the empty one removed below.
  const empty = current ? !counts.hasRecords && !(await isHeld(current)) : false;
  const joined = [];
  for (const shopId of viewer ? [await lastUsed(shopIds)] : shopIds) {
    if (await appDb.shops.get(shopId)) continue;
    await join(shopId, { open: false });
    joined.push(shopId);
  }
  // Wiring 85: the shop used last on this phone, not the first in the list.
  const target = await lastUsed(shopIds);
  // Wiring 90: an owner with records on this phone chooses first; the server shop opens after the answer.
  if (current && !empty && current !== target && isLocalOnly(current) && isOwner()) {
    // Kept on the phone until answered: after a reload the app asks again (src/sync/startUp.js).
    await markPending(current);
    ask({ localId: current, target, counts, next, maxShops: planShopLimit(reply, target), shopCount: shopIds.length });
    return { joined, opened: null, replaced: null, parked: null, question: true, sync: null };
  }
  setStartRoute(next);
  try {
    await withLimit(open(target), limitMs);
  } catch (error) {
    // Not opened, so nothing remounts: a later opening must not start on this route (76 without its code). A shop
    // that is only late keeps it: it still remounts when it opens, and 76 must be there then.
    if (!(error instanceof LoadingLimitError)) setStartRoute(null);
    throw error;
  }
  let replaced = null;
  let parked = null;
  if (empty && current && current !== target) {
    await remove(current);
    replaced = current;
  } else if (current && current !== target && isLocalOnly(current)) {
    // Wiring 90, 91: a local-only shop with records is kept, parked (never opened by start-up or synced).
    // Only a salesperson reaches this (an owner was asked above): the counts are kept for the note (91).
    await park(current, counts);
    parked = current;
  }
  return { joined, opened: target, replaced, parked, sync: null };
}
