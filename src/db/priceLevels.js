import { db as defaultDb } from "./db.js";
import { addThing, isDeleted, updateThing } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";

// Price levels (tests/fixtures/contract/README.md "Price levels"). Every shop has one base level, made by
// the server with its own id, so it is read from what was pulled and never worked out or made here; its
// name stays null and it is never archived (the server refuses both). A level is archived, never deleted.
export const MAX_ACTIVE_PRICE_LEVELS = 5; // the base level included
export const PRICE_LEVEL_NAME_MAX = 40;

const isActive = (level) => (level.archivedAt === undefined || level.archivedAt === null) && !isDeleted(level);
const baseFirst = (level) => (level.isBase === true ? 0 : 1);

// The levels in use: the base level first, then by sort.
export async function levelsActive(database = defaultDb) {
  return (await database.priceLevels.toArray()).filter(isActive).sort((left, right) =>
    baseFirst(left) - baseFirst(right) ||
    (left.sort ?? 0) - (right.sort ?? 0) ||
    String(left.id).localeCompare(String(right.id)));
}

// A level name as it is saved: no control character (the server refuses one), trimmed, at most 40 characters.
export function cleanPriceLevelName(name) {
  return Array.from(String(name ?? "").replace(/\p{Cc}/gu, " ").trim()).slice(0, PRICE_LEVEL_NAME_MAX).join("").trim();
}

// The levels a shop has in use, counting the base level also while this phone holds no record of it.
export function activePriceLevelCount(activeLevels) {
  return activeLevels.filter((level) => level.isBase !== true).length + 1;
}

// "required", "duplicate" or null. selfId: the level being renamed. baseName: what the screen shows for a
// base level without a name, so no other level can take that word.
export function priceLevelNameProblem(name, activeLevels, { selfId = null, baseName }) {
  const clean = cleanPriceLevelName(name).toLocaleLowerCase();
  if (!clean) return "required";
  const shown = activeLevels.filter((level) => level.id !== selfId && level.isBase !== true).map((level) => level.name);
  const base = activeLevels.find((level) => level.isBase === true);
  shown.push(base?.name || baseName);
  return shown.some((other) => String(other ?? "").trim().toLocaleLowerCase() === clean) ? "duplicate" : null;
}

// A new level, last in the order. `baseName` as for priceLevelNameProblem.
export async function createPriceLevel(name, { baseName, database = defaultDb, now = Date.now() } = {}) {
  assertCan("manage_price_levels");
  return runTransactionWithTimeout(database, [database.priceLevels], async () => {
    const active = await levelsActive(database);
    if (activePriceLevelCount(active) >= MAX_ACTIVE_PRICE_LEVELS) throw new TypeError("The shop already has the most price levels.");
    assertNameFree(name, active, { baseName });
    const held = await database.priceLevels.toArray();
    const sort = Math.max(0, ...held.map((level) => level.sort ?? 0)) + 1;
    const record = { name: cleanPriceLevelName(name), isBase: false, sort, archivedAt: null, createdAt: now };
    await addThing(database.priceLevels, record);
    return record.id;
  });
}

// Only `name` changes, merged field by field like an item's. The same name again writes nothing.
export async function renamePriceLevel(id, name, { baseName, database = defaultDb } = {}) {
  assertCan("manage_price_levels");
  return runTransactionWithTimeout(database, [database.priceLevels], async () => {
    const current = await ownLevel(database, id);
    const clean = cleanPriceLevelName(name);
    if (clean === current.name) return;
    assertNameFree(clean, await levelsActive(database), { selfId: id, baseName });
    await updateThing(database.priceLevels, id, { name: clean });
  });
}

// Out of use, with its prices kept: old sales show its name. Nothing brings it back.
export async function archivePriceLevel(id, { database = defaultDb, now = Date.now() } = {}) {
  assertCan("manage_price_levels");
  return runTransactionWithTimeout(database, [database.priceLevels], async () => {
    await ownLevel(database, id);
    await updateThing(database.priceLevels, id, { archivedAt: now });
  });
}

// A level the owner may change: in use, and not the base level.
async function ownLevel(database, id) {
  const level = await database.priceLevels.get(id);
  if (!level || !isActive(level) || level.isBase === true) throw new TypeError("This price level cannot be changed.");
  return level;
}

function assertNameFree(name, activeLevels, options) {
  const problem = priceLevelNameProblem(name, activeLevels, options);
  if (problem) throw new TypeError(`The price level name is ${problem}.`);
}

// The base level's id, or null while this phone has not pulled it (or never signed in).
export async function baseLevelId(database = defaultDb) {
  return (await database.priceLevels.toArray()).find((level) => level.isBase === true)?.id ?? null;
}

// Does the shop sell at more than one price? One level in use besides the base level is enough: the base level
// is there also while this phone holds no record of it. activeLevels: levelsActive().
export const sellsAtLevels = (activeLevels) => activeLevels.some((level) => level.isBase !== true);

export async function hasPriceLevels(database = defaultDb) {
  return sellsAtLevels(await levelsActive(database));
}
