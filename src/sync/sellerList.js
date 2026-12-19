// Shared phone (docs/handoff/contract/README.md, "Shared phone"; wiring 87, 88): the seller list of
// this phone in one shop, from GET /v1/device/sellers?shopId= (auth/device-sellers.json). Read at
// sign-in and at every sync while online (src/sync/engine.js); offline the phone uses what it kept.
// Kept per shop in the shop's own database, in its device-local syncState table (never synced, never
// in a backup): { shared, sellers: [{ userId, name, pinSet, salt, hash, pinVersion, iterations }] }.
// Salts and hashes are kept; a typed PIN never is. A shop that is not shared keeps nothing here and
// the app behaves as on any phone. A person the owner removed or a phone switched off is gone at the
// next read.
import { currentShopDatabase, resolveDatabase } from "../db/db.js";
import { shopAccount } from "../db/shopAccounts.js";
import { getAuthState } from "./auth.js";
import { isOwnerAccount, isOwnerSession } from "./role.js";

export const SELLERS_KEY = "sellers";

const EMPTY = Object.freeze({ loaded: false, shared: false, sellers: Object.freeze([]) });
const NOT_SHARED = Object.freeze({ ...EMPTY, loaded: true });
const lists = new Map();
const listeners = new Set();

function emit() {
  for (const listener of [...listeners]) listener();
}

export function subscribeSellerList(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// rules_global.owner_lock point 7: an owner session never uses a kept seller list (one left by a
// salesperson who signed in here before). The owner: the signed-in account; signed out, the one that last
// signed in to this shop. A shop nobody ever signed in to has no account, so it is not meant here.
function ownerUses(shopId) {
  const auth = getAuthState();
  return auth.state === "signedIn" ? isOwnerSession(auth) : isOwnerAccount(shopAccount(shopId));
}

// The list kept in memory for `shopId` (EMPTY until loadSellerList ran for it); for an owner always a
// phone that is not shared. Every screen, question and save asks here, so this is the one place. What is
// kept stays, for the next salesperson sign-in.
export function sellerListOf(shopId) {
  const list = lists.get(shopId) ?? EMPTY;
  return list.shared && ownerUses(shopId) ? NOT_SHARED : list;
}

// A shared phone in this shop: the owner switched on "Several people sell on this phone".
export function isSharedPhone(shopId) {
  return sellerListOf(shopId).shared === true;
}
function cleanSeller(seller) {
  if (!seller || typeof seller.userId !== "string" || !seller.userId) return null;
  const text = (value) => (typeof value === "string" && value ? value : null);
  const hash = text(seller.hash);
  const salt = text(seller.salt);
  return {
    userId: seller.userId,
    name: typeof seller.name === "string" ? seller.name : "",
    pinSet: seller.pinSet === true && Boolean(hash && salt),
    salt,
    hash,
    pinVersion: Number.isSafeInteger(seller.pinVersion) ? seller.pinVersion : 0,
    iterations: Number.isSafeInteger(seller.iterations) && seller.iterations > 0 ? seller.iterations : null
  };
}

// The one answer to "is this phone shared?": the owner's switch is on AND the seller list has at least
// one person. An empty list turns every shared-phone behaviour off (no "Who is selling?", no chip, no
// idle lock): selling never stops because of a setting; sales are the signed-in account's.
export function sharedActive(stored) {
  return stored?.shared === true && Array.isArray(stored.sellers) && stored.sellers.length > 0;
}

// In memory `shared` is the effective answer (sharedActive); `switchOn` is the owner's raw switch.
function remember(shopId, stored) {
  const sellers = stored?.shared === true ? (stored.sellers ?? []).map(cleanSeller).filter(Boolean) : [];
  const list = stored?.shared === true
    ? { ...stored, loaded: true, switchOn: true, shared: sharedActive({ shared: true, sellers }), sellers }
    : { ...EMPTY, loaded: true };
  lists.set(shopId, Object.freeze(list));
  emit();
  return list;
}

function shopIdOf(database) {
  return resolveDatabase(database).shopId ?? null;
}

// Reads what this shop keeps into memory. Returns the list.
export async function loadSellerList(database = currentShopDatabase()) {
  const real = resolveDatabase(database);
  return remember(shopIdOf(real), await real.syncState.get(SELLERS_KEY));
}

export async function readStoredSellers(database = currentShopDatabase()) {
  return (await resolveDatabase(database).syncState.get(SELLERS_KEY)) ?? null;
}

// Writes the kept record (null: nothing kept) and the memory copy.
export async function writeStoredSellers(database, record) {
  const real = resolveDatabase(database);
  if (record?.shared === true) await real.syncState.put({ ...record, key: SELLERS_KEY });
  else await real.syncState.delete(SELLERS_KEY);
  return remember(shopIdOf(real), record);
}

// The server's answer -> what is kept: shared and, only while shared, the sellers.
export function sellersFromReply(reply) {
  if (reply?.shared !== true) return null;
  return { shared: true, sellers: (Array.isArray(reply.sellers) ? reply.sellers : []).map(cleanSeller).filter(Boolean) };
}

// --- 88 CHANGE: a seller's own PIN (README "Shared phone", POST /v1/device/sellers/{userId}/pin) ---
// Kept next to the list: pending { userId: { baseVersion, salt, hash } } (changed here, not yet sent),
// ownVersion { userId: pinVersion } (the version whose PIN the seller chose here) and resetNotice
// { userId: true } (the owner reset the PIN while a change waited). The phone checks the new PIN at
// once, offline too; the server gets it at the next sync.

async function updateStored(database, change) {
  const real = resolveDatabase(database);
  let next = null;
  await real.transaction("rw", real.syncState, async () => {
    const current = await real.syncState.get(SELLERS_KEY);
    next = current?.shared === true ? change(structuredClone(current)) : null;
    if (next) await real.syncState.put({ ...next, key: SELLERS_KEY });
  });
  if (next) remember(shopIdOf(real), next);
  return next;
}

// After a right PIN: true when the person must first choose their own (the owner set or reset it and
// they have not changed it since).
export function needsOwnPin(list, seller) {
  if (!seller?.pinSet) return false;
  if (list?.pending?.[seller.userId]) return false;
  return list?.ownVersion?.[seller.userId] !== seller.pinVersion;
}

// The new salt and hash (made by the caller from the typed PIN) are kept at once and queued.
export function keepOwnPin(database, userId, { salt, hash }) {
  return updateStored(database, (record) => {
    const seller = record.sellers?.find((entry) => entry.userId === userId);
    if (!seller) return record;
    const baseVersion = record.pending?.[userId]?.baseVersion ?? seller.pinVersion;
    Object.assign(seller, { salt, hash, pinSet: true });
    record.pending = { ...record.pending, [userId]: { baseVersion, salt, hash } };
    if (record.resetNotice) delete record.resetNotice[userId];
    return record;
  });
}

export function clearResetNotice(database, userId) {
  return updateStored(database, (record) => {
    if (record.resetNotice?.[userId]) delete record.resetNotice[userId];
    return record;
  });
}

const errorCode = (error) => error?.code ?? error?.body?.error ?? "";

// Sends each waiting change. Accepted: the new version is the seller's own. pin_version_conflict: the
// change is dropped and the owner's PIN works again (the list is read next). Refused for good (not
// shared, not on the list, no first PIN): dropped. Offline or a server error: kept for the next sync.
async function sendPending(database, shopId, sendSellerPin) {
  const stored = await readStoredSellers(database);
  const pending = Object.entries(stored?.pending ?? {});
  if (!pending.length || typeof sendSellerPin !== "function") return;
  for (const [userId, change] of pending) {
    let outcome;
    try {
      const reply = await sendSellerPin(userId, { shopId, baseVersion: change.baseVersion, salt: change.salt, hash: change.hash });
      outcome = { sent: true, pinVersion: reply?.pinVersion };
    } catch (error) {
      const code = errorCode(error);
      if (code === "pin_version_conflict") outcome = { conflict: true };
      else if (error?.status === 403 || error?.status === 404 || code === "seller_pin_not_set") outcome = { dropped: true };
      else continue;
    }
    await updateStored(database, (record) => {
      if (record.pending?.[userId]?.hash !== change.hash) return record;
      delete record.pending[userId];
      if (outcome.sent && Number.isSafeInteger(outcome.pinVersion)) {
        record.ownVersion = { ...record.ownVersion, [userId]: outcome.pinVersion };
        const seller = record.sellers.find((entry) => entry.userId === userId);
        if (seller) seller.pinVersion = outcome.pinVersion;
      }
      if (outcome.conflict) {
        if (record.ownVersion) delete record.ownVersion[userId];
        record.resetNotice = { ...record.resetNotice, [userId]: true };
      }
      return record;
    });
  }
}

// The server's list with what this phone keeps of its own: a change not sent yet stays the PIN that
// works here while the server's version is still the one it started from; when the owner reset the
// PIN meanwhile (a newer version), the change is dropped.
function mergeKept(fresh, kept) {
  if (!fresh) return null;
  const onList = new Set(fresh.sellers.map((seller) => seller.userId));
  const only = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([userId]) => onList.has(userId)));
  const pending = only(kept?.pending);
  const resetNotice = only(kept?.resetNotice);
  const ownVersion = only(kept?.ownVersion);
  for (const seller of fresh.sellers) {
    const change = pending[seller.userId];
    if (!change) continue;
    if (seller.pinVersion === change.baseVersion) {
      Object.assign(seller, { salt: change.salt, hash: change.hash, pinSet: true });
    } else {
      delete pending[seller.userId];
      delete ownVersion[seller.userId];
      resetNotice[seller.userId] = true;
    }
  }
  return { ...fresh, pending, ownVersion, resetNotice };
}

// One read of the list (sign-in, each sync while online), after sending the waiting PIN changes.
// `fetchSellers(shopId)` and `sendSellerPin(userId, body)` are the transport's. An owner's session
// never asks: the device endpoints are a salesperson's. A failure keeps what is kept.
export async function refreshSellerList(shopId, { fetchSellers, sendSellerPin, database = currentShopDatabase(), auth = getAuthState() } = {}) {
  if (typeof fetchSellers !== "function" || auth?.state !== "signedIn" || isOwnerSession(auth)) return { skipped: true };
  await sendPending(database, shopId, sendSellerPin);
  const reply = await fetchSellers(shopId);
  const real = resolveDatabase(database);
  let list = null;
  await real.transaction("rw", real.syncState, async () => {
    const kept = await real.syncState.get(SELLERS_KEY);
    list = mergeKept(sellersFromReply(reply), kept);
    if (list) await real.syncState.put({ ...list, key: SELLERS_KEY });
    else await real.syncState.delete(SELLERS_KEY);
  });
  return { list: remember(shopIdOf(real), list) };
}

// --- 88 USE: wrong tries, per person, kept on the phone (they survive a reload) ---
export const SELLER_TRIES_KEY = "sellerTries";
export const MAX_WRONG_TRIES = 5;
export const WRONG_TRIES_WAIT_MS = 60_000;

export async function readTries(database, userId) {
  const record = await resolveDatabase(database).syncState.get(SELLER_TRIES_KEY);
  const entry = record?.people?.[userId];
  return { count: entry?.count ?? 0, lockedUntil: entry?.lockedUntil ?? 0 };
}

// `next(current)` gives the person's new entry (null removes it) from the one stored, read in the
// same transaction, so two wrong PINs at once both count.
async function writeTries(database, userId, next) {
  const real = resolveDatabase(database);
  let entry = null;
  await real.transaction("rw", real.syncState, async () => {
    const record = (await real.syncState.get(SELLER_TRIES_KEY)) ?? { key: SELLER_TRIES_KEY, people: {} };
    const stored = record.people[userId];
    entry = next({ count: stored?.count ?? 0, lockedUntil: stored?.lockedUntil ?? 0 });
    if (entry) record.people[userId] = entry;
    else delete record.people[userId];
    await real.syncState.put(record);
  });
  return entry;
}

// One wrong PIN. The fifth starts the 1-minute wait (and the count starts again after it).
export function noteWrongTry(database, userId, now = Date.now()) {
  return writeTries(database, userId, (current) => {
    const count = current.count + 1;
    return count >= MAX_WRONG_TRIES ? { count: 0, lockedUntil: now + WRONG_TRIES_WAIT_MS } : { count, lockedUntil: current.lockedUntil };
  });
}

export async function clearTries(database, userId) {
  await writeTries(database, userId, () => null);
}

// Tests: forget the memory copies.
export function resetSellerListMemory() {
  lists.clear();
  emit();
}
