// Sales by seller (wiring 33 SALES BY SELLER): the names of the shop's staff accounts. Asked from the
// server when My money opens; the last list loaded is kept on the phone, per shop, in the shop's own
// device-local syncState table (never synced, never in a backup), with names and ids only. Not signed
// in, offline or refused: the kept list. Nothing kept either: no names, and those sellers' sales go on
// the row Another person.
import { currentShopDatabase, resolveDatabase } from "../db/db.js";
import { getShopState } from "../db/shopState.js";
import { getAuthState, listStaff } from "../sync/auth.js";

export const STAFF_NAMES_KEY = "staffNames";

function cleanStaff(list) {
  return (Array.isArray(list) ? list : [])
    .filter((person) => typeof person?.userId === "string" && person.userId && typeof person.name === "string" && person.name.trim())
    .map((person) => ({ userId: person.userId, name: person.name }));
}

const toMap = (staff) => new Map(staff.map((person) => [person.userId, person.name]));

// The staff names this phone kept for the shop (an empty Map when none).
export async function rememberedStaffNames(database = currentShopDatabase()) {
  const kept = await resolveDatabase(database).syncState.get(STAFF_NAMES_KEY).catch(() => null);
  return toMap(cleanStaff(kept?.staff));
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
  const clean = cleanStaff(staff);
  await resolveDatabase(database).syncState.put({ key: STAFF_NAMES_KEY, staff: clean }).catch(() => {});
  return toMap(clean);
}
