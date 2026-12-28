import { db as defaultDb } from "./db.js";

// Price levels (tests/fixtures/contract/README.md "Price levels"): read only. Every shop has one base
// level, made by the server with its own id, so it is read from what was pulled and never worked out.
// A level is archived, never deleted.
const isActive = (level) => level.archivedAt === undefined || level.archivedAt === null;
const baseFirst = (level) => (level.isBase === true ? 0 : 1);

// The levels in use: the base level first, then by sort.
export async function levelsActive(database = defaultDb) {
  return (await database.priceLevels.toArray()).filter(isActive).sort((left, right) =>
    baseFirst(left) - baseFirst(right) ||
    (left.sort ?? 0) - (right.sort ?? 0) ||
    String(left.id).localeCompare(String(right.id)));
}

// The base level's id, or null while this phone has not pulled it (or never signed in).
export async function baseLevelId(database = defaultDb) {
  return (await database.priceLevels.toArray()).find((level) => level.isBase === true)?.id ?? null;
}

// Does the shop sell at more than one price? A shop with only its base level does not.
export async function hasPriceLevels(database = defaultDb) {
  return (await levelsActive(database)).length >= 2;
}
