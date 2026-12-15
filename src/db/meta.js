import Dexie from "dexie";
import { createId } from "../lib/ids.js";
import { db as defaultDb, resolveDatabase } from "./db.js";

// Local-only identity (target-data-model.md 4b): one record on this device, made at first use and
// never changed. shopId is ALWAYS present (made here, registered with the server later). Never synced,
// never stamped. A restore sets shopId and localOwnerActorId from the backup and keeps deviceId and
// installId (the same shop and owner on a new device).
export const META_KEY = "local";

// One read per database; cleared when the database closes (a reload or a deleted test database).
const cache = new WeakMap();
const watched = new WeakSet();

function watchClose(database) {
  if (watched.has(database)) return;
  watched.add(database);
  database.on("close", () => cache.delete(database));
}

function newMeta(database) {
  return {
    key: META_KEY,
    // 1G-1: an opened shop database carries its shopId and this device’s ids (src/db/shops.js).
    deviceId: database.deviceId ?? createId(),
    installId: database.installId ?? createId(),
    localOwnerActorId: createId(),
    shopId: database.shopId ?? createId(),
    schemaVersion: database.verno
  };
}

// Reads the record, or makes it when missing, in its own read-write transaction. IndexedDB runs
// read-write transactions on the same table one after another, so two tabs asking at the same moment
// still make one record: the second finds the first one's record.
function readOrCreate(database) {
  return Dexie.ignoreTransaction(() => database.transaction("rw", database.meta, async () => {
    const stored = await database.meta.get(META_KEY);
    if (stored) return stored;
    const made = newMeta(database);
    await database.meta.add(made);
    return made;
  }));
}

async function readInRunning(database) {
  const stored = await database.meta.get(META_KEY);
  if (stored) return stored;
  const made = newMeta(database);
  await database.meta.add(made);
  return made;
}

export function getMeta(given = defaultDb) {
  // Keyed by the real database: after a shop switch, `db` reaches another one.
  const database = resolveDatabase(given);
  watchClose(database);
  let pending = cache.get(database);
  // Inside a save whose transaction already includes this database's meta (a sale taking its receipt
  // number, src/db/receiptNumber.js): read it there. A transaction of its own would wait for this one.
  const running = Dexie.currentTransaction;
  if (!pending && running?.db === database && running.mode === "readwrite" && running.storeNames.includes("meta")) {
    // Not cached: a record made here goes away if that save fails.
    return readInRunning(database);
  }
  if (!pending) {
    pending = readOrCreate(database).catch((error) => {
      cache.delete(database);
      throw error;
    });
    cache.set(database, pending);
  }
  // Called inside another save's transaction (one that does not include meta): keep that one alive
  // while the meta record is read in its own transaction.
  return Dexie.currentTransaction ? Dexie.waitFor(pending) : pending;
}

// Restore: the shop and owner come from the backup; deviceId and installId stay this device's.
// Runs inside the restore transaction (which includes meta); the cache is dropped so the next
// getMeta reads the record as committed.
export async function setShopIdentity({ shopId, localOwnerActorId }, given = defaultDb) {
  const database = resolveDatabase(given);
  const current = (await database.meta.get(META_KEY)) ?? newMeta(database);
  const next = { ...current, shopId, localOwnerActorId };
  await database.meta.put(next);
  cache.delete(database);
  return next;
}

// Tests only: forget the cached record (as a reload would).
export function forgetMetaCache(database = defaultDb) {
  cache.delete(resolveDatabase(database));
}
