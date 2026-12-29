// A real shop (fake IndexedDB) for the tests of saving an upload: src/upload/saveUpload.js.
import Dexie from "dexie";
import assert from "node:assert/strict";
import { appDb } from "../../src/db/appDb.js";
import { currentShopDatabase } from "../../src/db/db.js";
import { rememberShopAccounts } from "../../src/db/shopAccounts.js";
import { closeShop, createShop, openShop } from "../../src/db/shops.js";
import { createId } from "../../src/lib/ids.js";
import { resetAuthMemory } from "../../src/sync/auth.js";
import { CAPABILITIES } from "../../src/sync/capabilities.js";
import { checkUploadText } from "../../src/upload/readUpload.js";
import { saveItemsUpload, saveStockUpload } from "../../src/upload/saveUpload.js";

export const ITEMS_HEAD = "Item name,Selling price,Cost,Quantity,Unit,Low stock warning";
export const STOCK_HEAD = "Item name,Quantity,Cost,New selling price";

// Every shop gone, one new shop open, nobody ever signed in (so everything is allowed). Returns its id.
export async function freshUploadShop() {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  return openAnotherShop();
}

// One more shop on the same phone, open instead of the one before.
export async function openAnotherShop(name = "Kiosk") {
  const { id } = await createShop(name);
  await openShop(id);
  return id;
}

// The open shop's account, signed out: with all capabilities but the ones named.
export async function without(shopId, ...names) {
  await rememberShopAccounts([shopId], {
    userId: "u-1", role: "owner", capabilities: CAPABILITIES.filter((name) => !names.includes(name)), limits: {}, planId: "test"
  }, { replace: true });
}

// Rows of a file read against the open shop, as the upload screen will read them.
export async function readRows(kind, rows, { shopId, ...options } = {}) {
  const database = currentShopDatabase();
  const text = [kind === "items" ? ITEMS_HEAD : STOCK_HEAD, ...rows].join("\n");
  const read = checkUploadText(text, { kind, items: await database.products.toArray(), shopId: shopId ?? database.shopId, ...options });
  assert.equal(read.ok, true, JSON.stringify(read.problem));
  return read;
}

// Every change of the file, as ticks.
export const allTicks = (read, fields = ["price", "cost", "warning"]) => read.rows.flatMap(({ row, changes }) =>
  changes.filter(({ field }) => fields.includes(field)).map(({ field }) => ({ row, field })));

export async function uploadItems(rows, options = {}) {
  const read = await readRows("items", rows);
  return saveItemsUpload({ read, uploadId: createId(), ticked: allTicks(read), ...options });
}

export async function uploadStock(rows, options = {}) {
  const read = await readRows("stock", rows);
  return saveStockUpload({ read, uploadId: createId(), arrivedOn: dayText(), ticked: allTicks(read, ["price"]), ...options });
}

export function dayText(daysBack = 0, now = new Date()) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

export async function itemNamed(name, database = currentShopDatabase()) {
  return (await database.products.toArray()).find((item) => item.name === name);
}

// Everything the shop holds, to show that nothing was saved.
export async function wholeShop(database = currentShopDatabase()) {
  return Object.fromEntries(await Promise.all(database.tables.map(async (table) => [table.name, await table.toArray()])));
}

export async function assertNothingSaved(work, problem) {
  const before = await wholeShop();
  assert.deepEqual(await work(), { ok: false, problem });
  assert.deepEqual(await wholeShop(), before);
}

const OWN = ["id", "productId", "deliveryId", "createdAt", "updatedAt"];
const UPLOAD_FIELDS = ["uploadId", "uploadFingerprint"];

// A record without what differs between any two saves (ids and times); a clock keeps its fields and devices.
// `uploaded`: the record must carry the two upload fields, and only those are taken out as well.
export function comparable(record, { uploaded = false } = {}) {
  const { fieldClock, ...fields } = structuredClone(record);
  const clock = fieldClock && Object.fromEntries(Object.entries(fieldClock).map(([field, { d }]) => [field, d]));
  if (uploaded) {
    for (const field of UPLOAD_FIELDS) {
      assert.equal(typeof fields[field], "string", `${field} is on the record`);
      delete fields[field];
      if (clock) {
        assert.ok(clock[field], `${field} has a clock`);
        delete clock[field];
      }
    }
  }
  for (const field of OWN) delete fields[field];
  return { ...fields, ...(clock && { fieldClock: clock }) };
}
