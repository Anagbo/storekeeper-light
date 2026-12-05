// Shared phone (docs/handoff/contract/README.md, "Shared phone"; wiring 87, 88): the seller list of
// this phone in one shop, from GET /v1/device/sellers?shopId= (auth/device-sellers.json). Read at
// sign-in and at every sync while online (src/sync/engine.js); offline the phone uses what it kept.
// Kept per shop in the shop's own database, in its device-local syncState table (never synced, never
// in a backup): { shared, sellers: [{ userId, name, pinSet, salt, hash, pinVersion, iterations }] }.
// Salts and hashes are kept; a typed PIN never is. A shop that is not shared keeps nothing here and
// the app behaves as on any phone. A person the owner removed or a phone switched off is gone at the
// next read.
import { currentShopDatabase, resolveDatabase } from "../db/db.js";
import { getAuthState } from "./auth.js";
import { isOwnerSession } from "./role.js";

export const SELLERS_KEY = "sellers";

const EMPTY = Object.freeze({ loaded: false, shared: false, sellers: Object.freeze([]) });
const lists = new Map();
const listeners = new Set();

function emit() {
  for (const listener of [...listeners]) listener();
}

export function subscribeSellerList(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The list kept in memory for `shopId` (EMPTY until loadSellerList ran for it).
export function sellerListOf(shopId) {
  return lists.get(shopId) ?? EMPTY;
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

function remember(shopId, stored) {
  const list = stored?.shared === true
    ? { ...stored, loaded: true, shared: true, sellers: (stored.sellers ?? []).map(cleanSeller).filter(Boolean) }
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

// One read of the list (sign-in, each sync while online). `fetchSellers(shopId)` is the transport's.
// An owner's session never asks: the device endpoint is a salesperson's. A failure keeps what is kept.
export async function refreshSellerList(shopId, { fetchSellers, database = currentShopDatabase(), auth = getAuthState() } = {}) {
  if (typeof fetchSellers !== "function" || auth?.state !== "signedIn" || isOwnerSession(auth)) return { skipped: true };
  const reply = await fetchSellers(shopId);
  return { list: await writeStoredSellers(database, sellersFromReply(reply)) };
}

// Tests: forget the memory copies.
export function resetSellerListMemory() {
  lists.clear();
  emit();
}
