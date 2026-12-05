// Wiring 90 This phone has records from before (approved 5 Dec 2026). After an OWNER sign-in to a server
// shop, when the phone's local-only shop holds records (src/db/localRecords.js), the server shop does not
// open yet: the question is held here (in memory) and PosApp shows it (LocalRecordsQuestion.jsx) over the
// screen. The owner must choose; nothing is deleted either way. Both answers then open the server shop.
// - Keep as another shop: the local shop goes to the owner's account as a new shop (its own id), is
//   recorded as the owner's and syncs once (its waiting changes go under the owner's id), then the
//   server shop opens.
// - Leave on this phone only: the local shop is parked (src/db/shops.js), then the server shop opens.
import { useSyncExternalStore } from "react";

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

// The plan's shop limit as the sign-in reply gave it (limits.max_shops), or null when it has none.
export function planShopLimit(reply) {
  const max = reply?.limits?.max_shops;
  return Number.isSafeInteger(max) && max >= 0 ? max : null;
}

// True when the plan is known to be full: the owner already has max_shops shops.
export function shopLimitReached(question) {
  return question?.maxShops != null && question.shopCount >= question.maxShops;
}

