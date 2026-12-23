import { useSyncExternalStore } from "react";
import { currentShopId } from "../db/shops.js";
import { subscribeShop } from "../db/shopState.js";
import { secondsUntil } from "../lib/countdown.js";
import { isInUndoWindow, UNDO_WINDOW_MS } from "../lib/undoWindow.js";
import { subscribeAuth } from "../sync/auth.js";
import { isLocked, subscribeOwnerLock } from "../sync/ownerLock.js";
import { can } from "../sync/role.js";
import { currentOwnerKey } from "./saleDraft.js";
import { requestSaveModules, withSaveModule } from "./saveModules.js";

// rules_global.delivery_correction point 4: the last Stock arrived Save, while it can be undone. MEMORY ONLY: what
// recordStockArrived gave back holds a cost, so it is never stored, never logged and never put on globalThis or in
// the route params. It is dropped, not only hidden: after ten seconds, when Undo is pressed, on a newer Save, and
// when the shop or the person changes or the phone locks (a reload starts empty).
let held = null; // { undo, savedAt, ownerKey, seconds }; a new object at each change
let stopWatching = null;
const listeners = new Set();

function secondsLeft(savedAt, now = Date.now()) {
  return isInUndoWindow(savedAt, now) ? secondsUntil(savedAt + UNDO_WINDOW_MS, now) : 0;
}

function set(next) {
  held = next;
  for (const listener of listeners) listener();
}

function follow() {
  if (!held) return;
  const seconds = secondsLeft(held.savedAt);
  if (seconds <= 0 || isLocked() || held.ownerKey !== currentOwnerKey()) dropStockUndo();
  else if (seconds !== held.seconds) set({ ...held, seconds });
}

function watch() {
  const timer = setInterval(follow, 250);
  const stops = [subscribeShop(follow), subscribeAuth(follow), subscribeOwnerLock(follow)];
  return () => {
    clearInterval(timer);
    for (const stop of stops) stop();
  };
}

export function dropStockUndo() {
  stopWatching?.();
  stopWatching = null;
  if (held) set(null);
}

// saved: what recordStockArrived returned. Only the owner's, and only in the shop it was saved in (the shop may
// have been switched while the save ran).
export function holdStockUndo(saved) {
  dropStockUndo();
  const [first] = saved ?? [];
  if (!first || !saved.undo || first.shopId !== currentShopId() || !can("correct_debts")) return;
  const seconds = secondsLeft(first.createdAt);
  if (seconds <= 0) return;
  // The file the Save itself came from, so it is on the phone; asked for now, so Undo starts at once.
  requestSaveModules(["stock"]);
  set({ undo: saved.undo, savedAt: first.createdAt, ownerKey: currentOwnerKey(), seconds });
  stopWatching = watch();
}

// Undo was pressed: the strip goes at once, so it is pressed once. A refusal (too late, counted since, already
// corrected, not allowed) or a failure says nothing; nothing was written then.
export async function undoHeldStock() {
  follow();
  const undo = held?.undo;
  if (!undo) return;
  dropStockUndo();
  try {
    await withSaveModule("stock", ({ undoStockArrivedSave }) => undoStockArrivedSave(undo));
  } catch (error) {
    console.error("Could not undo the stock that arrived.", error?.code ?? error?.name);
  }
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const heldSeconds = () => held?.seconds ?? 0;

// The seconds left; 0 when there is nothing to undo.
export function useStockUndoSeconds() {
  return useSyncExternalStore(subscribe, heldSeconds);
}
