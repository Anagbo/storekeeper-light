// Shared phone (wiring 15, 87, 88): who is selling on this phone now. Kept in memory only, so a
// reload asks again. Chosen on 87 + 88; cleared by Switch on 15, by sign-out, by a shop switch, when
// the person leaves the seller list or the phone stops being shared (an empty seller list counts: see
// sharedActive in sellerList.js, and a waiting sale then finishes), and after 5 minutes without
// activity (a touch, a key or a navigation), which asks 87 again. No PIN is ever here.
import { getShopState, subscribeShop } from "../db/shopState.js";
import { subscribeAuth } from "./auth.js";
import { isOwnerSession, isViewerSession } from "./role.js";
import { isSharedPhone, sellerListOf, subscribeSellerList } from "./sellerList.js";

export const IDLE_LOCK_MS = 5 * 60_000;

// asking: 87 is open; pinFor: the userId whose 88 is open over it.
let state = Object.freeze({ shopId: null, seller: null, asking: false, pinFor: null });
let pendingAction = null;
let idleTimer = null;
const listeners = new Set();

function set(changes) {
  state = Object.freeze({ ...state, ...changes });
  for (const listener of [...listeners]) listener();
}

export function getSellingAs() {
  return state;
}

export function subscribeSellingAs(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The person selling in `shopId` (the open shop), or null. Records made now carry their userId.
export function chosenSeller(shopId = getShopState().shopId) {
  return state.seller && state.shopId === shopId ? state.seller : null;
}

function stopIdle() {
  if (idleTimer !== null) globalThis.clearTimeout(idleTimer);
  idleTimer = null;
}

// Activity (touch, key, navigation): the 5 minutes start again. Nothing runs while nobody is chosen.
export function noteActivity() {
  stopIdle();
  if (!state.seller) return;
  idleTimer = globalThis.setTimeout(() => {
    idleTimer = null;
    if (!state.seller) return;
    pendingAction = null;
    set({ seller: null, asking: true, pinFor: null });
  }, IDLE_LOCK_MS);
  idleTimer?.unref?.();
}

// 87 opens. `then` runs once a person is chosen (the save, or Add items on 15, continues).
export function askWhoIsSelling(then = null) {
  pendingAction = typeof then === "function" ? then : null;
  set({ asking: true, pinFor: null });
}

// The one gate before anything is recorded: on a shared phone with nobody chosen (never chosen, Switch
// or the idle lock) 87 opens and true comes back, so the caller stops there; `then` runs the same save
// again once a person is chosen. Anywhere else false: the caller goes straight on. Call it before the
// save marks itself busy, so a closed 87 leaves the screen as it was.
export function askSellerFirst(then) {
  const { shopId } = getShopState();
  if (!isSharedPhone(shopId) || chosenSeller(shopId)) return false;
  askWhoIsSelling(then);
  return true;
}

export function openSellerPin(userId) {
  set({ asking: true, pinFor: userId });
}

// 88 Back: the list again.
export function backToWhoIsSelling() {
  set({ pinFor: null });
}

// 87 Close: nobody chosen; the action that asked is dropped.
export function closeWhoIsSelling() {
  pendingAction = null;
  set({ asking: false, pinFor: null });
}

// A right PIN (and, when asked, a new own PIN) on 88.
export function chooseSeller(seller, shopId = getShopState().shopId) {
  const then = pendingAction;
  pendingAction = null;
  set({ shopId, seller: Object.freeze({ userId: seller.userId, name: seller.name }), asking: false, pinFor: null });
  noteActivity();
  then?.();
}

// Switch on 15: the choice is cleared and 87 asks.
export function switchSeller() {
  stopIdle();
  pendingAction = null;
  set({ seller: null, asking: true, pinFor: null });
}

export function clearSeller() {
  stopIdle();
  pendingAction = null;
  if (state.seller || state.asking) set({ seller: null, asking: false, pinFor: null });
}

// The chosen person must still be on the list of a shared phone in the open shop.
function followList() {
  const { shopId } = getShopState();
  const list = sellerListOf(shopId);
  if (!list.loaded) return;
  if (!list.shared) {
    // The list emptied (or the switch went off) while a sale waited on 87: the sale finishes as the
    // signed-in account instead of being dropped.
    const waiting = state.asking ? pendingAction : null;
    clearSeller();
    waiting?.();
    return;
  }
  if (state.seller && state.shopId === shopId && !list.sellers.some((seller) => seller.userId === state.seller.userId)) clearSeller();
}

let lastShopId = getShopState().shopId;
subscribeShop(() => {
  const { shopId } = getShopState();
  if (shopId === lastShopId) return;
  lastShopId = shopId;
  clearSeller();
});
// An owner's session has no chosen seller (sellerListOf): one chosen before the owner signed in is
// forgotten, with a sale that waited on 87, so neither comes back at the next salesperson sign-in.
subscribeAuth((auth) => {
  if (auth.state !== "signedIn" || isOwnerSession(auth) || isViewerSession(auth)) clearSeller();
});
subscribeSellerList(followList);

// Tests.
export function resetSellingAs() {
  stopIdle();
  pendingAction = null;
  set({ shopId: null, seller: null, asking: false, pinFor: null });
}
