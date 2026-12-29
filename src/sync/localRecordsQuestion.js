// Wiring 90 This phone has records from before (approved 5 Dec 2026). After an OWNER sign-in to a server
// shop, when the phone's local-only shop holds records (src/db/localRecords.js), the server shop does not
// open yet: the question is held here and PosApp shows it (LocalRecordsQuestion.jsx) over the screen. The
// local shop's row keeps `pendingChoice` until an answer succeeds, so after a reload src/sync/startUp.js
// asks again before any shop opens. The owner must choose; nothing is deleted either way. Both answers
// then open the server shop.
// - Keep as another shop: the local shop goes to the owner's account as a new shop (its own id), is
//   recorded as the owner's and syncs once (its waiting changes go under the owner's id), then the
//   server shop opens.
// - Leave on this phone only: the local shop is parked (src/db/shops.js), then the server shop opens.
import { useSyncExternalStore } from "react";
import { rememberShopAccounts } from "../db/shopAccounts.js";
import { clearPendingChoice, getShopRecord, openShop, parkShop, saveShopName, unparkShop, withShopDatabase } from "../db/shops.js";
import { posText as t } from "../pos/startTexts.js";
import { addShop, getAuthState } from "./auth.js";
import { startShopSync, stopShopSync } from "./engine.js";
import { limit } from "./role.js";
import { setStartRoute } from "./signInFlow.js";

let pending = null;
const listeners = new Set();

function set(next) {
  pending = next;
  for (const listener of [...listeners]) listener();
}

// { localId, target, counts, next, maxShops, shopCount } or null.
export function localRecordsQuestion() {
  return pending;
}

export function askLocalRecordsQuestion(question) {
  set(question ? { ...question } : null);
}

// Tests only.
export function dropLocalRecordsQuestion() {
  set(null);
}

export function subscribeLocalRecordsQuestion(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocalRecordsQuestion() {
  return useSyncExternalStore(subscribeLocalRecordsQuestion, localRecordsQuestion, localRecordsQuestion);
}

// The plan's shop limit: the sign-in reply's (limits.max_shops), else the one the phone keeps for the
// server shop (limit("max_shops"), src/sync/role.js), or null when neither has one.
export function planShopLimit(reply, target) {
  const max = reply?.limits?.max_shops;
  if (Number.isSafeInteger(max) && max >= 0) return max;
  return target ? limit("max_shops", { shopId: target }) : null;
}

// True when the plan is known to be full: the owner already has max_shops shops.
export function shopLimitReached(question) {
  if (question?.limitReached) return true;
  return question?.maxShops != null && question.shopCount >= question.maxShops;
}

// The plan's shop limit a limit_reached refusal names, else the one the sign-in gave, else null.
export function refusedShopLimit(error, question = pending) {
  const body = error?.body;
  for (const value of [body?.limit, body?.limits?.max_shops, body?.max_shops, question?.maxShops]) {
    if (Number.isSafeInteger(value) && value >= 0) return value;
  }
  return null;
}

// The server reached max_shops (reason limit_reached): from now on Keep stays disabled with the reason.
export function noteShopLimit(limit) {
  if (!pending) return;
  set({ ...pending, limitReached: true, maxShops: limit ?? pending.maxShops });
}

async function openServerShop(question, open) {
  setStartRoute(question.next);
  await open(question.target);
  await clearPendingChoice(question.localId);
  set(null);
}

// The server takes a shop name of 1 to 100 characters, not blank (invalid_shopName). A local shop
// without such a name (never named: "") goes as the default; the owner can rename it in Settings.
export function keptShopName(name) {
  const own = String(name ?? "").trim();
  return own && own.length <= 100 ? own : t("localRecords.keptShopName");
}

// Keep as another shop. Throws (the question stays) when the server refuses or cannot be reached.
export async function keepAsAnotherShop({
  add = addShop,
  remember = rememberShopAccounts,
  startSync = startShopSync,
  stopSync = stopShopSync,
  open = openShop,
  readRecord = getShopRecord,
  unpark = unparkShop
} = {}) {
  const question = pending;
  if (!question) return false;
  // The local shop is the open one right after the sign-in; after a reload no shop is open.
  await withShopDatabase(question.localId, async (database) => {
    const record = await readRecord(database);
    // The local shop's own id, name (keptShopName) and country: a new shop on the owner's account.
    // Already in the session's shops (an earlier try got that far): not added twice.
    const shopName = keptShopName(record?.name);
    if (!getAuthState().shopIds?.includes(question.localId)) {
      await add({ shopId: question.localId, shopName, country: record?.country });
    }
    const { userId, capabilities, limits, planCapabilities, planId } = getAuthState();
    // The owner's plan goes with it, when the session has one.
    const plan = Array.isArray(capabilities) ? { capabilities, limits, planCapabilities, planId } : {};
    await remember([question.localId], { userId, role: "owner", ...plan }, { replace: true });
    // The name on this phone is the one sent; saved before the sync, so it goes with the shop record.
    if (shopName !== record?.name) await saveShopName(shopName, { database });
    // A Leave that parked it and then could not open the server shop: a kept shop is not parked.
    await unpark(question.localId);
    // One sync now sends its waiting changes, under the owner's id (the engine gives unsent events the
    // signed-in user's id). A failure leaves them waiting on this phone; they go the next time the shop
    // is open.
    await startSync(question.localId, { database }).run("signIn");
    stopSync();
  });
  await openServerShop(question, open);
  return true;
}

// Leave on this phone only: the local shop is parked (never opened by start-up, never synced, listed in
// Your shops for the owner), then the server shop opens.
export async function leaveOnThisPhone({ park = parkShop, open = openShop } = {}) {
  const question = pending;
  if (!question) return false;
  await park(question.localId);
  await openServerShop(question, open);
  return true;
}

