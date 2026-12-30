// Wiring 92 You were removed / moved (AccessLost, approved 6 Dec 2026). The server answers a sync,
// refresh or sign-in with one of three reasons (tests/fixtures/contract/auth/errors):
//   removed_from_shop: the owner removed this person from the shop;
//   moved_shop: the owner moved this person to another shop (toShopId, toShopName);
//   device_revoked: the owner removed this phone.
// One access-lost state for the phone, kept in appDb.meta "accessLost" so it survives a reload, while
// the screen is up. Separately, the shop's unsent records are held: its row in appDb.shops gets
// `held: { userId, reason, at }`, userId being the person who made the unsent records. A held shop is
// never pushed, whoever signs in: nothing goes to a shop the person no longer belongs to, and nothing is
// sent under another person's id. Nothing in it is deleted (deleteShop refuses it, the sign-in cleanup
// skips it); the mark lives on the shop's row, so it survives a reload and a restart. Sign out and
// Continue in {shop} clear the screen but keep the hold. The hold ends only when that same person is
// signed in again with the shop in the session (re-added): the next sync sends the records under
// their own id. While the server refuses the person everything (403 on pulls too), the shop does not
// sync at all.
import { aliasesOf } from "../db/accountAliases.js";
import { appDb } from "../db/appDb.js";
import { accountsWithPhone, shopAccount } from "../db/shopAccounts.js";
import { currentShopCountry, getShopState } from "../db/shopState.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { ApiError, getAuthState } from "./auth.js";
import { isViewerAccount } from "./role.js";

export const ACCESS_LOST_KEY = "accessLost";
export const ACCESS_LOST_REASONS = Object.freeze(["removed_from_shop", "moved_shop", "device_revoked"]);

let state = null;
let loaded = null;
const listeners = new Set();

function emit() {
  for (const listener of listeners) listener(state);
}

export function getAccessLost() {
  return state;
}

export function subscribeAccessLost(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The kept state, read once per app start.
export function loadAccessLost() {
  loaded ??= appDb.meta.get(ACCESS_LOST_KEY).then((stored) => {
    if (stored && ACCESS_LOST_REASONS.includes(stored.reason) && !state) {
      const { key: _key, ...rest } = stored;
      state = rest;
      emit();
      if (rest.viewer) void import("./viewerLost.js").then(({ finishViewerLost }) => finishViewerLost(rest)).catch(() => {});
    }
    return state;
  }).catch(() => state);
  return loaded;
}

// Tests: as after a reload (nothing in memory; the kept state is read again).
export function resetAccessLostMemory() {
  state = null;
  loaded = null;
}

// The reason an error carries, or "" (any other error is handled as before).
export function accessLostReason(error) {
  if (!(error instanceof ApiError)) return "";
  return ACCESS_LOST_REASONS.includes(error.code) ? error.code : "";
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Holds the shop's unsent records for `userId` (kept when already held).
export async function holdShop(shopId, { userId = null, reason = "", now = Date.now() } = {}) {
  if (typeof shopId !== "string" || !shopId) return;
  await appDb.transaction("rw", appDb.shops, async () => {
    const row = await appDb.shops.get(shopId);
    if (row && !row.held) await appDb.shops.update(shopId, { held: { userId, reason, at: now } });
  });
}

export async function heldShop(shopId) {
  return (typeof shopId === "string" && (await appDb.shops.get(shopId))?.held) || null;
}

// For the sync engine, before a push: true while the shop's records are held, whoever is signed in.
// The hold ends here only when the person it belongs to (held.userId, the one who made the records) is
// signed in again with the shop in the session. A hold without a known person never ends by itself.
export async function outboxHeld(shopId, auth = getAuthState()) {
  const held = await heldShop(shopId);
  if (!held) return false;
  // The same person re-added after a server reset has a new id; the one held is among its aliases.
  const samePerson = typeof held.userId === "string" && held.userId !== "" &&
    (held.userId === auth?.userId || (await aliasesOf(shopId, auth?.userId)).includes(held.userId));
  if (auth?.state === "signedIn" && samePerson && auth.shopIds?.includes(shopId)) {
    await appDb.shops.update(shopId, { held: undefined });
    return false;
  }
  return true;
}

// The screen comes up, kept for a reload.
export async function keepAccessLost(next) {
  await appDb.meta.put({ key: ACCESS_LOST_KEY, ...next });
  state = next;
  emit();
}

// Is the refusal about an owner who may only look? { userId } or null. At a sign-in (phone, as typed) it is about the
// account this phone keeps with that number, else about who is signed in here. Only he gets the names in the body.
function viewerOf(error, { phone, shopId }) {
  const auth = getAuthState();
  const who = phone
    ? accountsWithPhone(toInternationalPhone(phone, currentShopCountry())).find(isViewerAccount)
    : auth.userId ? auth : shopAccount(shopId);
  const named = typeof (error.body?.removedByName ?? error.body?.byName) === "string";
  return named || isViewerAccount(who) ? { userId: who?.userId ?? null } : null;
}

// A sync, refresh or sign-in answered with one of the reasons: the screen comes up (kept for a reload)
// and the shop's unsent records are held. Returns the state, or null when the error is not one of them.
// phone: the number typed, at a sign-in.
export async function noteAccessLost(error, { shopId = getShopState().shopId, now = Date.now(), phone = "" } = {}) {
  const reason = accessLostReason(error);
  if (!reason) return null;
  const auth = getAuthState();
  const viewer = reason === "moved_shop" ? null : viewerOf(error, { phone, shopId });
  if (viewer) {
    // One shop closed for him while others stay: that one goes by itself (viewerShops.js), no page.
    if (!phone && reason === "removed_from_shop" && auth.state === "signedIn" && auth.shopIds.length && !auth.shopIds.includes(shopId)) return null;
    return (await import("./viewerLost.js")).noteViewerLost(error, { ...viewer, reason, now });
  }
  if (!shopId) return null;
  const userId = auth.userId ?? shopAccount(shopId)?.userId ?? null;
  const row = await appDb.shops.get(shopId);
  const next = {
    reason,
    shopId,
    shopName: text(row?.name) || (shopId === getShopState().shopId ? text(getShopState().name) : ""),
    ...(reason === "moved_shop" && { toShopId: text(error.body?.toShopId), toShopName: text(error.body?.toShopName) }),
    userId,
    at: now
  };
  await holdShop(shopId, { userId, reason, now });
  await keepAccessLost(next);
  return state;
}

// Sign out, Continue in {shop}, or access back: the screen goes. The hold stays (outboxHeld ends it).
export async function clearAccessLost() {
  await appDb.meta.delete(ACCESS_LOST_KEY);
  state = null;
  emit();
}
