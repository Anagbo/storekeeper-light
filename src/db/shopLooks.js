import { ApiError } from "../sync/auth.js";
import { isLocked } from "../sync/ownerLock.js";
import { can, isOwner } from "../sync/role.js";
import { db } from "./db.js";
import { OwnerOnlyError } from "./ownerOnly.js";
import { currentShopId, updateShopFields } from "./shops.js";

// rules_global.looks_setting: the two looks the owner chose for the shop, a short key each, are fields of the
// shop record (synced, last write wins per field, in the backup). null or absent = not chosen. What is drawn
// also needs planAllows() (src/sync/role.js) and a known key: src/theme/resolvePalette.js.
const LOOK_KINDS = Object.freeze({
  palette: Object.freeze({ field: "appPalette", capability: "choose_palette" }),
  export: Object.freeze({ field: "exportLook", capability: "choose_export_look" })
});
export const SHOP_LOOK_FIELDS = Object.freeze(Object.values(LOOK_KINDS).map(({ field }) => field));
export const LOOK_KEY_MAX = 32;
export const NO_LOOKS = Object.freeze({ appPalette: null, exportLook: null });

// What the server takes: 1 to 32 characters with no control character. It refuses the whole shop change for
// anything else, an empty text too.
export function isLookKey(value) {
  return typeof value === "string" && value.length >= 1 && value.length <= LOOK_KEY_MAX && !/\p{Cc}/u.test(value);
}

// { appPalette, exportLook } of the open shop, read from its record (a pulled change is there at once); nothing
// chosen while no shop is open. By the open shop's id, not getShopRecord(): that one may have to make the meta
// record, which a live query refuses, and the looks may be the first thing read when a shop opens.
export async function getShopLooks() {
  const shopId = currentShopId();
  const record = shopId ? await db.shop.get(shopId) : null;
  const chosen = (field) => (isLookKey(record?.[field]) ? record[field] : null);
  return { appPalette: chosen("appPalette"), exportLook: chosen("exportLook") };
}

// kind "palette" or "export"; key null (or an empty text) clears the choice and is saved as null. The person
// is checked before the plan, as the server does: OwnerOnlyError, then the plan's not_in_plan (planRefusalOf).
export async function setShopLook(kind, key) {
  const look = Object.hasOwn(LOOK_KINDS, kind) ? LOOK_KINDS[kind] : null;
  if (!look) throw new TypeError("Choose palette or export as the kind of look.");
  if (!isOwner() || isLocked()) throw new OwnerOnlyError();
  if (!can(look.capability)) throw new ApiError(0, "not_in_plan");
  const value = key === "" ? null : key;
  if (value !== null && !isLookKey(value)) throw new TypeError(`A look is a key of 1 to ${LOOK_KEY_MAX} characters.`);
  await updateShopFields({ [look.field]: value });
  return value;
}

// Restore (src/utils/backup.js): a shop record from a file, without a look the server would refuse. Returns
// the record to write and how many looks were left out.
export function withoutBadLooks(record) {
  const bad = SHOP_LOOK_FIELDS.filter((field) => record[field] !== undefined && record[field] !== null && !isLookKey(record[field]));
  if (!bad.length) return { record, leftOut: 0 };
  const kept = { ...record, ...(record.fieldClock && { fieldClock: { ...record.fieldClock } }) };
  for (const field of bad) {
    delete kept[field];
    delete kept.fieldClock?.[field];
  }
  return { record: kept, leftOut: bad.length };
}
