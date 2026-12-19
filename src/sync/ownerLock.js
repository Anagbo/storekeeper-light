// The owner lock (rules_global.owner_lock): an owner who lends this phone locks it into the screens of a
// salesperson until the owner's 4-digit lock PIN is typed. src/sync/role.js asks isLocked() here, so every
// can() follows it. The screens: src/pos/OwnerLock.jsx and the Lock row of the Menu.
// - Kept per PHONE: one record in the app database (appDb.meta "ownerLock"): { userId, salt, hash, iterations,
//   locked, tries: { count, lockedUntil } }. Never synced, never in a backup. The PIN itself is never kept or
//   logged. Unlocked with a PIN set, the record stays (locked false).
// - Read into memory before the first render (src/sync/startUp.js, src/db/shops.js openShop). An open shop
//   answers locked until it was read, and a failed read answers locked.
// - It survives everything except Unlock with the PIN, a fresh sign-in by the person who set it (which also
//   forgets the PIN), and clearing the site data.
// - Every tab: a change is announced on a BroadcastChannel (no content) and the others read the record again;
//   a tab also reads it again when it gets the focus, which is enough where there is no BroadcastChannel.
import { useSyncExternalStore } from "react";
import { appDb } from "../db/appDb.js";
import { getShopState, remountApp, subscribeShop } from "../db/shopState.js";
import { makeSellerHash, verifySellerPin } from "../lib/sellerPinHash.js";
import { getAuthState } from "./auth.js";
import { isOwnerSession } from "./role.js";
import { noteWrongTryIn, readTriesIn, waitSeconds } from "./wrongTries.js";

export const OWNER_LOCK_KEY = "ownerLock";
export const OWNER_LOCK_CHANNEL = "storekeeper-owner-lock";

// Why the lock was not changed (a caller's mistake, not a wrong PIN): notOwner (no signed-in owner), noPin (no
// lock PIN of this owner), pinSet (there is one already: changeLockPin), locked (unlock first).
export class OwnerLockError extends Error {
  constructor(code) {
    super(`The owner lock was not changed (${code}).`);
    this.name = "OwnerLockError";
    this.code = code;
  }
}

// --- State ---

// read: what the last read said; "unread" until the first one, "failed" when it could not be read. pinOf: the user
// id of the owner whose lock PIN is kept on this phone, or null.
let state = { read: "unread", locked: true, pinOf: null };
// Counts this tab's own writes, so a read that started before one never puts the older answer back.
let writes = 0;
let channel = null;
let watching = false;
const listeners = new Set();

// The moment the phone locks (point 5), in this tab and in every other one that hears of it: the app remounts,
// so no figure, history or draft of the owner stays in a screen's memory.
function setState(next) {
  if (next.read === state.read && next.locked === state.locked && next.pinOf === state.pinOf) return;
  const wasLocked = isLocked();
  state = next;
  for (const listener of [...listeners]) listener();
  if (!wasLocked && next.read !== "unread" && isLocked() && getShopState().shopId !== null) remountApp();
}

// A record that does not plainly say false is locked.
const isRecordLocked = (record) => Boolean(record) && record.locked !== false;
const show = (record) => setState({ read: "done", locked: isRecordLocked(record), pinOf: record?.userId ?? null });

function changed(record) {
  writes += 1;
  show(record);
  channel?.postMessage("changed");
}

// Before the first read there is nothing to protect while no shop is open (the start opens one only after the
// read); with a shop open the answer is locked.
export function isLocked() {
  return state.read === "unread" ? getShopState().shopId !== null : state.locked;
}

export function subscribeOwnerLock(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function subscribe(listener) {
  const stops = [subscribeOwnerLock(listener), subscribeShop(listener)];
  return () => stops.forEach((stop) => stop());
}

export function useIsLocked() {
  return useSyncExternalStore(subscribe, isLocked);
}

// For Settings (Change and Remove): the phone is unlocked and has a lock PIN of `auth`, the signed-in owner. It
// follows a change made in another tab too.
export function useMayChangeLockPin(auth) {
  const pinOf = useSyncExternalStore(subscribe, () => state.pinOf);
  return !useIsLocked() && isOwnerSession(auth) && Boolean(auth.userId) && pinOf === auth.userId;
}

// --- The record ---

const readRecord = () => appDb.meta.get(OWNER_LOCK_KEY);

// `change(record)` runs in the transaction that read the record, and writes there itself.
function withRecord(change) {
  return appDb.transaction("rw", appDb.meta, async () => change(await readRecord()));
}

async function keep(record) {
  await appDb.meta.put({ ...record, key: OWNER_LOCK_KEY });
  return record;
}

// Where the wrong tries are kept (src/sync/wrongTries.js).
const lockTries = {
  read: async () => (await readRecord())?.tries,
  update: (next) => withRecord(async (record) => {
    const tries = next(record?.tries);
    if (record) await keep({ ...record, tries });
    return tries;
  })
};

// Reads the record into memory. Never throws: a failed read answers locked.
export async function loadOwnerLock() {
  watchOtherTabs();
  for (;;) {
    const before = writes;
    let record;
    try {
      record = await readRecord();
    } catch (error) {
      console.warn("The owner lock could not be read.", error?.name);
      setState({ read: "failed", locked: true, pinOf: null });
      return;
    }
    if (before === writes) {
      show(record);
      return;
    }
  }
}

function watchOtherTabs() {
  if (watching) return;
  watching = true;
  const reread = () => { void loadOwnerLock(); };
  globalThis.window?.addEventListener?.("focus", reread);
  try {
    channel = new globalThis.BroadcastChannel(OWNER_LOCK_CHANNEL);
    channel.onmessage = reread;
    // Node (the tests): an open channel does not keep the process running.
    channel.unref?.();
  } catch {
    channel = null;
  }
}

// --- What the screens call ---

// Has the signed-in owner a lock PIN on this phone? No: Lock asks for one first (setLockPin). Another person's PIN
// is not theirs to lock with.
export async function hasLockPin() {
  const { userId } = getAuthState();
  return Boolean(userId) && (await readRecord())?.userId === userId;
}

// The seconds still to wait after 5 wrong tries, before any PIN is typed (0: none).
export async function lockWaitSeconds({ now = Date.now() } = {}) {
  return waitSeconds(await readTriesIn(lockTries), now);
}

// The signed-in owner's user id; nobody else may set a PIN or lock.
function ownerId() {
  const auth = getAuthState();
  if (!isOwnerSession(auth) || !auth.userId) throw new OwnerLockError("notOwner");
  return auth.userId;
}

// The first Lock: keeps the PIN's salt and hash, and locks. A PIN another owner left here unlocked is replaced
// (that person is not the one who could sign in to unlock).
export async function setLockPin(pin) {
  const userId = ownerId();
  const made = await makeSellerHash(pin);
  changed(await withRecord((record) => {
    if (isRecordLocked(record)) throw new OwnerLockError("locked");
    if (record?.userId === userId) throw new OwnerLockError("pinSet");
    return keep({ userId, ...made, locked: true, tries: null });
  }));
}

// Lock with the PIN already set. Only the owner who set it: after a forgotten PIN only they can sign in to unlock.
export async function lock() {
  const userId = ownerId();
  changed(await withRecord((record) => {
    if (isRecordLocked(record)) return record;
    if (record?.userId !== userId) throw new OwnerLockError("noPin");
    return keep({ ...record, locked: true });
  }));
}

// Checks `pin` and, when it is right, runs onRight(record) in the same transaction (it returns the record as it
// then is). Returns { status: "ok" | "wrong" } or { status: "wait", seconds }. During the wait even the right PIN
// is refused, also when several are typed at once (the tries are read in the transaction that decides).
async function checkPin(pin, onRight, now) {
  const seen = await readRecord();
  const right = seen && !waitSeconds(seen.tries, now) ? await verifySellerPin(pin, seen) : false;
  const { answer, record } = await withRecord(async (current) => {
    const wait = waitSeconds(await readTriesIn(lockTries), now);
    if (wait) return { answer: { status: "wait", seconds: wait }, record: current };
    if (right && current?.hash === seen.hash) return { answer: { status: "ok" }, record: await onRight(current) };
    const started = waitSeconds(await noteWrongTryIn(lockTries, now), now);
    return { answer: started ? { status: "wait", seconds: started } : { status: "wrong" }, record: current };
  });
  if (answer.status === "ok") changed(record);
  return answer;
}

export async function unlock(pin, { now = Date.now() } = {}) {
  const record = await readRecord();
  if (!isRecordLocked(record)) {
    // Another tab unlocked it, or the read before this one failed.
    show(record);
    return { status: "ok" };
  }
  return checkPin(pin, (current) => keep({ ...current, locked: false, tries: null }), now);
}

// Change and remove need the phone unlocked and ask the current PIN, with the same wrong tries as Unlock.
async function assertUnlockedWithPin() {
  const record = await readRecord();
  if (!record) throw new OwnerLockError("noPin");
  if (isRecordLocked(record)) throw new OwnerLockError("locked");
}

export async function changeLockPin(current, next, { now = Date.now() } = {}) {
  await assertUnlockedWithPin();
  const made = await makeSellerHash(next);
  return checkPin(current, (record) => keep({ ...record, ...made, tries: null }), now);
}

export async function removeLockPin(current, { now = Date.now() } = {}) {
  await assertUnlockedWithPin();
  return checkPin(current, () => appDb.meta.delete(OWNER_LOCK_KEY), now);
}

// A fresh sign-in (src/sync/auth.js saveSignIn) by the person who set the PIN: unlocked, and the PIN forgotten.
// Anyone else's sign-in leaves the lock as it is.
export async function clearOnFreshSignIn(userId) {
  const cleared = await withRecord(async (record) => {
    if (!userId || record?.userId !== userId) return false;
    await appDb.meta.delete(OWNER_LOCK_KEY);
    return true;
  });
  if (cleared) changed(undefined);
}

// Tests only: as before the app started.
export function resetOwnerLockMemory() {
  setState({ read: "unread", locked: true, pinOf: null });
}
