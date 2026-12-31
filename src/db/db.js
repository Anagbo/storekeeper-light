import Dexie from "dexie";
import { isSyncedTable } from "../sync/syncedTables.js";

// Data model 1G-1 (backend-and-sync-design.md section 17, target-data-model.md section 13): one
// database per shop (`storekeeper-shop-{shopId}`) plus a small app database (src/db/appDb.js).
// The single database before 1G-1 held test data only; it is deleted once at start
// (src/db/shops.js startShops), never migrated. This is the last destructive change.
export const OLD_DATABASE_NAME = "StoreKeeperLight";
export const SHOP_DATABASE_PREFIX = "storekeeper-shop-";

export function shopDatabaseName(shopId) {
  return `${SHOP_DATABASE_PREFIX}${shopId}`;
}

// The shop tables grew in steps before 1G-1 (v15 to v18, kept below as the record of what each
// step added). A shop database starts directly at the full schema (version 2 since 1H-1).
// The v14 tables and indexes, except products: string id (UUID v7) and defaultPricePesewas.
// reminders (rules_global.reminders): one "reminder sent" event per tap on a WhatsApp reminder
// button. Local only, appended, never edited. A person is matched by customerId only (data model 1C).
export const SCHEMA_V15 = Object.freeze({
  products: "id, name, category, defaultPricePesewas, updatedAt, syncStatus, synced, [name+updatedAt], [syncStatus+updatedAt], [category+name]",
  transactions: "id, type, customerId, supplierId, createdAt, timestamp, updatedAt, syncStatus, synced, [type+createdAt], [syncStatus+createdAt], [createdAt+id], [type+timestamp], [synced+timestamp], [supplierId+createdAt]",
  debts: "id, customerId, customerName, customer_name, phone, customer_phone, status, amountPesewas, updatedAt, syncStatus, synced, [status+updatedAt], [customerName+status], [syncStatus+updatedAt], [status+updatedAt+id], [status+amountPesewas+id], [status+created_at], nextDueDate",
  customers: "id, customerId, name, nameLower, phone, totalDebtPesewas, createdAt, updatedAt",
  settings: "key",
  payments: "id, customerId, debtId, createdAt, paymentMethod, syncStatus, synced, [customerId+createdAt], [debtId+createdAt], [syncStatus+createdAt]",
  suppliers: "id, name, nameLower, phone, createdAt, updatedAt",
  planPayments: "id, planId, createdAt, status, method, [planId+createdAt]",
  draftSales: "id, status, flow, updatedAt",
  reminders: "id, customerId, nameLower, createdAt"
});


// v16 only adds the device-local meta table (one record, src/db/meta.js) and keeps all data.
export const SCHEMA_V16 = Object.freeze({ ...SCHEMA_V15, meta: "key" });


// v17 adds signatures (data model 1D, target-data-model.md section 6): an event table, one drawn
// signature per credit event or debt. The unique [targetType+targetId] index makes attach-once a rule
// of the database too. Keeps all data.
export const SCHEMA_V17 = Object.freeze({
  ...SCHEMA_V16,
  signatures: "id, &[targetType+targetId], customerId, createdAt"
});


// v18 adds stockEvents (data model 1F, target-data-model.md section 12): an event table, one record
// per stock in, count or adjustment of a tracked item. Never edited; a mistake gets a reversal event.
// Keeps all data.
export const SCHEMA_V18 = Object.freeze({
  ...SCHEMA_V17,
  stockEvents: "id, productId, kind, reversalOf, createdAt, [productId+createdAt]"
});

// 1G-1: a shop database holds every table above plus `shop`, one record (a thing: id, name,
// createdAt, updatedAt, v) that is the home of the shop name. Shop-level settings (MoMo number and
// network, payout number, shop phone, sell mode, setup flag, starter categories, show estimated
// profit, signature threshold), draft sales and save attempts stay in its `settings` and
// `draftSales` tables; drafts and save attempts are never synced. Device settings and business keys
// live in the app database (src/db/appDb.js).
// 1H-1, version 2 (keeps all data, index changes only): the indexes on duplicate fields that were
// removed (debts.created_at and transactions.timestamp; createdAt is the one creation time) are
// dropped. None was read.
export const SHOP_SCHEMA_V4 = Object.freeze({
  ...SCHEMA_V18,
  transactions: "id, type, customerId, supplierId, createdAt, updatedAt, syncStatus, synced, [type+createdAt], [syncStatus+createdAt], [createdAt+id], [supplierId+createdAt]",
  debts: "id, customerId, customerName, customer_name, phone, customer_phone, status, amountPesewas, updatedAt, syncStatus, synced, [status+updatedAt], [customerName+status], [syncStatus+updatedAt], [status+updatedAt+id], [status+amountPesewas+id], nextDueDate",
  shop: "id",
  // Client sync 1, version 3 (adds tables, keeps all data). Device-local, never synced, never in a
  // backup. outbox: one row per local write to a synced table, in the same transaction as the write
  // (src/db/envelope.js), removed when the server accepts it. syncState: one record ("sync"): the
  // pull cursor, last push and pull times, status and last error. syncRejected: what the server
  // refused, with its reason, so nothing is dropped silently.
  outbox: "opId, recordId, table, createdAt, pushPriority",
  syncState: "key",
  syncRejected: "++id, recordId, table, at"
});

// Version 5 (price levels, adds tables, keeps all data): the shop's price levels and the items' prices
// at them, both synced things. A customer's priceLevelId and the level fields of a sale and its lines are
// not indexed, so they need no schema change.
export const SHOP_SCHEMA = Object.freeze({
  ...SHOP_SCHEMA_V4,
  priceLevels: "id",
  itemPrices: "id, productId, priceLevelId"
});
export const SHOP_SCHEMA_VERSION = 6;

// Shop switcher (wiring 85): the read-write transactions running now on any shop database. A save
// reaches its tables through `db`, which follows the open shop; the switch moves `db` only when none
// is running, so a save that started in one shop never finishes in the other.
const runningWrites = new Set();

function trackWrite(promise) {
  runningWrites.add(promise);
  const done = () => runningWrites.delete(promise);
  promise.then(done, done);
  return promise;
}

// Client sync 1: a read-write transaction that touches a synced table also takes the outbox, so the
// central writer (src/db/envelope.js) queues the change in the same transaction as the record, even
// when the caller named only its own tables.
function includeOutboxInWrites(database) {
  const transaction = database.transaction;
  database.transaction = function transactionWithOutbox(mode, ...rest) {
    if (typeof mode !== "string" || !mode.startsWith("rw") || typeof rest.at(-1) !== "function") {
      return transaction.call(this, mode, ...rest);
    }
    const scope = rest.pop();
    const tables = rest.flat();
    const names = tables.map((table) => (typeof table === "string" ? table : table?.name));
    if (names.some(isSyncedTable) && !names.includes("outbox")) tables.push("outbox");
    return trackWrite(transaction.call(this, mode, tables, scope));
  };
  return database;
}

// True while a read-write transaction runs on a shop database.
export function shopWriteRunning() {
  return runningWrites.size > 0;
}

const nextTask = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// Waits until no write runs, then calls `swap` in the same turn as the last check, so no new write can
// start between the check and the swap. After each wait one more task passes first: a save made of
// several steps starts its next step there and is waited for too.
export async function whenNoShopWrite(swap = () => {}) {
  for (;;) {
    while (runningWrites.size) await Promise.allSettled([...runningWrites]);
    await nextTask();
    if (!runningWrites.size) return swap();
  }
}

// A new, unopened Dexie for one shop. `shopId` and, once known, `deviceId` ride on the instance so
// the local meta record (src/db/meta.js) made in it carries this shop's id and this device's id.
// `indexedDB` and `IDBKeyRange` (scripts/sync-e2e.mjs only) give it its own IndexedDB, as on
// another phone.
export function createShopDatabase(shopId, { name = shopDatabaseName(shopId), indexedDB, IDBKeyRange } = {}) {
  const database = indexedDB ? new Dexie(name, { indexedDB, IDBKeyRange }) : new Dexie(name);
  database.version(3).stores({ ...SHOP_SCHEMA_V4, outbox: "opId, recordId, table, createdAt" });
  database.version(4).stores(SHOP_SCHEMA_V4).upgrade(tx =>
    tx.table("outbox").toCollection().modify(row => { row.pushPriority = row.resend ? 1 : 0; }));
  // One full pull: an app before version 5 moved its pull cursor past every priceLevel and itemPrice record
  // and kept none, so the cursor goes back to 0. The upgrade runs once per shop database, and what the
  // phone already holds is kept once (events by id, things merged by their clocks).
  const pullFromZero = tx => tx.table("syncState").where("key").equals("sync").modify(state => { state.cursor = 0; });
  database.version(5).stores(SHOP_SCHEMA).upgrade(pullFromZero);
  // Version 6 (no table or index changes): the same once more for returns (2.5.0), so none is missing. The ones an
  // older app did keep are counted again by recountReturnsOnce (src/db/refusedReturns.js).
  database.version(SHOP_SCHEMA_VERSION).stores(SHOP_SCHEMA).upgrade(pullFromZero);
  // IndexedDB orders equal index keys by primary key (opId). Boolean values cannot be index keys.
  database.outbox.hook("creating", (_key, row) => { row.pushPriority = row.resend ? 1 : 0; });
  database.shopId = shopId;
  return includeOutboxInWrites(database);
}

// The database every test uses when no shop was opened (src/db/shops.js openShop). The app always
// opens a shop before it renders (App.jsx), so it never reaches this one.
export const TEST_SHOP_DATABASE_NAME = `${SHOP_DATABASE_PREFIX}test`;
let fallbackDatabase = null;
let currentDatabase = null;

// The real Dexie of the current shop.
export function currentShopDatabase() {
  if (currentDatabase) return currentDatabase;
  fallbackDatabase ??= createShopDatabase(undefined, { name: TEST_SHOP_DATABASE_NAME });
  return fallbackDatabase;
}

// src/db/shops.js only: makes `database` the one `db` points at (null: none, back to the fallback).
export function setCurrentShopDatabase(database) {
  currentDatabase = database ?? null;
}

// `db` is the current shop's database. Every `import { db }` call site keeps working unchanged and
// reaches the shop that is open now, including calls made after a switch: each property read is
// forwarded to the current Dexie, and its methods run bound to it. Existing queries need no shop
// filter. A caller that keys something by the database (src/db/meta.js) asks resolveDatabase first.
const UNBOUND = new Set(["on", "constructor"]);
export const db = new Proxy(Object.create(Dexie.prototype), {
  get(_target, property) {
    const database = currentShopDatabase();
    const value = Reflect.get(database, property, database);
    return typeof value === "function" && !UNBOUND.has(property) ? value.bind(database) : value;
  },
  set(_target, property, value) {
    return Reflect.set(currentShopDatabase(), property, value);
  },
  has(_target, property) {
    return property in currentShopDatabase();
  }
});

// The real Dexie behind `database` (the current shop's when it is `db`).
export function resolveDatabase(database) {
  return database === db ? currentShopDatabase() : database;
}

export const storagePersistPromise =
  typeof navigator !== "undefined" && navigator.storage?.persist
    ? navigator.storage.persist().catch((error) => {
        console.warn("Persistent storage could not be enabled.", error);
        return false;
      })
    : Promise.resolve(false);
