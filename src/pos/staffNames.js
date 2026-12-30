// Sales by seller (wiring 33 SALES BY SELLER): the names of the shop's staff accounts. Asked from the
// server when My money opens; the last list loaded is kept on the phone, per shop, in the shop's own
// device-local syncState table (never synced, never in a backup), with names and ids only. Not signed
// in, offline or refused: the kept list. Nothing kept either: no names, and those sellers' sales go on
// the row Another person.
import { currentShopDatabase, resolveDatabase } from "../db/db.js";
import { getShopState } from "../db/shopState.js";
import { getAuthState, listStaff } from "../sync/auth.js";
import { isListedViewer } from "../sync/role.js";

export const STAFF_NAMES_KEY = "staffNames";

function cleanStaff(list) {
  return (Array.isArray(list) ? list : [])
    .filter((person) => typeof person?.userId === "string" && person.userId && typeof person.name === "string" && person.name.trim())
    // Only the owner who may only look is marked: the setup card on Home does not count him as a salesperson.
    .map((person) => ({ userId: person.userId, name: person.name, ...((person.viewer === true || isListedViewer(person)) && { viewer: true }) }));
}

// The people who can sell: with an owner who may only look, a shop with one seller stays one (no Sold by tags).
const toMap = (staff) => new Map(staff.filter((person) => !person.viewer).map((person) => [person.userId, person.name]));

// The staff names this phone kept for the shop (an empty Map when none).
export async function rememberedStaffNames(database = currentShopDatabase()) {
  const kept = await resolveDatabase(database).syncState.get(STAFF_NAMES_KEY).catch(() => null);
  return toMap(cleanStaff(kept?.staff));
}

// Keeps a staff list the server just sent for the open shop (also the one 82 loads).
export async function keepStaffNames(staff, database = currentShopDatabase()) {
  const clean = cleanStaff(staff);
  await resolveDatabase(database).syncState.put({ key: STAFF_NAMES_KEY, staff: clean }).catch(() => {});
  return clean;
}

export async function loadStaffNames({
  database = currentShopDatabase(),
  signedIn = getAuthState().state === "signedIn",
  shopId = getShopState().shopId,
  fetchStaff = listStaff
} = {}) {
  if (!signedIn || !shopId) return rememberedStaffNames(database);
  let staff;
  try {
    staff = await fetchStaff(shopId);
  } catch {
    return rememberedStaffNames(database);
  }
  if (!Array.isArray(staff)) return rememberedStaffNames(database);
  return toMap(await keepStaffNames(staff, database));
}

// Wiring 24 NAMES WITHOUT OPENING MY MONEY (12 Dec 2026): Today's transactions on the owner's phone,
// online, refreshes the kept list with the same fetch, at most once every 5 minutes (the time of the last
// ask is kept next to the list; a timestamp check, no timer). Silent: offline, signed out, refused or
// too soon, nothing is asked or changed. Returns true when a list was asked for.
export const STAFF_NAMES_ASKED_KEY = "staffNamesAskedAt";
export const STAFF_NAMES_REFRESH_MS = 5 * 60_000;

export async function refreshStaffNamesIfDue({
  owner,
  online,
  database = currentShopDatabase(),
  now = Date.now(),
  ...options
} = {}) {
  if (!owner || !online || (options.signedIn ?? getAuthState().state === "signedIn") !== true) return false;
  const { syncState } = resolveDatabase(database);
  const asked = await syncState.get(STAFF_NAMES_ASKED_KEY).catch(() => null);
  if (Number.isFinite(asked?.at) && now - asked.at >= 0 && now - asked.at < STAFF_NAMES_REFRESH_MS) return false;
  await syncState.put({ key: STAFF_NAMES_ASKED_KEY, at: now }).catch(() => {});
  await loadStaffNames({ database, ...options }).catch(() => {});
  return true;
}
