import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createShopDatabase, currentShopDatabase, db } from "../src/db/db.js";
import { createProduct, removeProduct, updateProduct } from "../src/db/products.js";
import { SAVE_TIMEOUT_MS } from "../src/db/runTransactionWithTimeout.js";
import { closeShop, openShop } from "../src/db/shops.js";
import { setTrackStock } from "../src/db/stock.js";
import { createId } from "../src/lib/ids.js";
import { saveItemsUpload, saveStockUpload } from "../src/upload/saveUpload.js";
import { allTicks, assertNothingSaved, dayText, freshUploadShop, itemNamed, openAnotherShop, readRows, uploadItems, uploadStock, wholeShop, without } from "./helpers/uploadShop.js";

// Upload run 2, ITEM 3: whole or not at all, once, in the right shop, by the right person.

let shopId;
beforeEach(async () => { shopId = await freshUploadShop(); });
after(() => closeShop());

const addItem = (name, more = {}) => createProduct({
  name, pricePesewas: 500, costPricePesewas: 400, stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 10_000 }, ...more
});
const readStock = (rows, options) => readRows("stock", rows, options);
const saveStock = (read, more = {}) => saveStockUpload({ read, uploadId: createId(), arrivedOn: dayText(), ...more });

test("each right that is missing refuses the whole file, inside the save", async () => {
  await addItem("Milo");
  const items = await readRows("items", ["Milo,6,,,,", "Bread,5,,7,,"]);
  const uncounted = await readRows("items", ["Milo,6,,,,", "Bread,5,,,,"]);
  const stock = await readStock(["Milo,10,,"]);
  const priced = await readStock(["Milo,10,,7"]);
  const saveItems = (read) => saveItemsUpload({ read, uploadId: createId(), ticked: allTicks(read) });
  const cases = [
    ["edit_items", () => saveItems(uncounted)], ["count_stock", () => saveItems(items)],
    // Upload stock is a right of its own; a ticked new selling price is an item edit too.
    ["upload_stock", () => saveStock(stock)], ["receive_stock", () => saveStock(stock)],
    ["edit_items", () => saveStock(priced, { ticked: allTicks(priced) })]
  ];
  for (const [needs, save] of cases) {
    await without(shopId, needs);
    await assertNothingSaved(save, { code: "not_allowed", needs });
  }
  await without(shopId, "count_stock", "receive_stock");
  assert.equal((await saveItems(uncounted)).ok, true, "no starting count: count_stock is not needed");
});

test("a counted item with none is a starting count too", async () => {
  await without(shopId, "count_stock");
  await assertNothingSaved(() => uploadItems(["Bread,5,,0,,"]), { code: "not_allowed", needs: "count_stock" });
});

test("the shop of the file: with another shop open nothing is saved in either", async () => {
  await addItem("Milo");
  const stock = await readStock(["Milo,10,,"]);
  const items = await readRows("items", ["Bread,5,,,,"]);
  const first = await wholeShop();
  await openAnotherShop("Market");
  await addItem("Milo");
  await assertNothingSaved(() => saveStock(stock), { code: "other_shop" });
  await assertNothingSaved(() => saveItemsUpload({ read: items, uploadId: createId() }), { code: "other_shop" });
  await openShop(shopId);
  assert.deepEqual(await wholeShop(), first);
  const unknown = await readRows("items", ["Bread,5,,,,"]);
  await assertNothingSaved(() => saveItemsUpload({ read: { ...unknown, shopId: null }, uploadId: createId() }), { code: "other_shop" });
});

test("a shop switch while the file is being saved: all of it is in the first shop", async () => {
  await addItem("Milo");
  const read = await readStock(["Milo,10,,"]);
  const [result, other] = await Promise.all([saveStock(read), openAnotherShop("Market")]);
  assert.equal(result.ok, true);
  assert.deepEqual([currentShopDatabase().shopId, await db.stockEvents.count()], [other, 0]);
  await openShop(shopId);
  assert.equal((await itemNamed("Milo")).onHandMilli, 20_000);
});

const wholesale = (name, input) => async () => updateProduct((await itemNamed(name)).id, { name, pricePesewas: 500, ...input });
// what another phone changed after the file was read, the rows that are not true any more
const CHANGES = [
  ["items", "an item with the name of a new row was made", ["Bread,5,,,,", "Milo,6,,,,"], () => addItem("bread"), [2]],
  ["items", "the price the owner saw is another one", ["Bread,5,,,,", "Milo,6,,,,"], wholesale("Milo", { pricePesewas: 550 }), [3]],
  ["items", "a price that was the same differs now", ["Milo,5,,,,", "Bread,5,,,,"], wholesale("Milo", { pricePesewas: 550 }), [2]],
  ["items", "the cost behind price_below_cost is another one", ["Milo,3,,,,"], wholesale("Milo", { costPricePesewas: 450 }), [2]],
  ["items", "the item is gone", ["Milo,6,,,,"], async () => removeProduct((await itemNamed("Milo")).id), [2]],
  ["stock", "the item is gone", ["Milo,6,,"], async () => removeProduct((await itemNamed("Milo")).id), [2]],
  ["stock", "the item has another name", ["Milo,6,,"], async () => updateProduct((await itemNamed("Milo")).id, { name: "Milo tin", pricePesewas: 500 }), [2]],
  ["stock", "counting was turned off", ["Milo,6,,"], async () => setTrackStock((await itemNamed("Milo")).id, false), [2]],
  ["stock", "the unit is another one", ["Milo,6,,"], wholesale("Milo", { stock: { trackStock: true, unit: "bag" } }), [2]],
  ["stock", "the old cost is another one", ["Milo,6,4.50,"], wholesale("Milo", { costPricePesewas: 420 }), [2]],
  ["stock", "an item that was not found is there now", ["Milo,6,,", "Gari,3,,"], () => addItem("Gari"), [3]],
  ["stock", "the name fits two items now", ["Milo,6,,", "Gari,3,,"], () => addItem("MILO", { name: "Mílo" }), [2]]
];

for (const [kind, what, rows, change, found] of CHANGES) {
  test(`check again, ${kind} file: ${what}`, async () => {
    await addItem("Milo");
    const read = await readRows(kind, rows);
    await change();
    const save = () => (kind === "items" ? saveItemsUpload({ read, uploadId: createId(), ticked: allTicks(read) }) : saveStock(read));
    await assertNothingSaved(save, { code: "check_again", rows: found });
  });
}

test("a change that touches no row of the file does not stop it: a sale, another item, a nearly equal name", async () => {
  await addItem("Milo tin");
  const stock = await readStock(["Milo tin,6,,"]);
  const items = await readRows("items", ["Bread loaf,5,,,,"]);
  await addItem("Bread loafs");
  await db.products.update((await itemNamed("Milo tin")).id, { onHandMilli: 7000 });
  assert.equal((await saveStock(stock)).ok, true);
  assert.equal((await saveItemsUpload({ read: items, uploadId: createId() })).ok, true);
});

test("two taps with one upload id: one save, and both get its result", async () => {
  await addItem("Milo");
  const read = await readStock(["Milo,10,4.50,"]);
  const uploadId = createId();
  const results = await Promise.all([saveStock(read, { uploadId }), saveStock(read, { uploadId })]);
  assert.equal(results[0].ok, true);
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(await saveStock(read, { uploadId }), results[0], "also when it is tried again later");
  assert.equal((await itemNamed("Milo")).onHandMilli, 20_000);
  const other = await readStock(["Milo,3,,"]);
  await assertNothingSaved(() => saveStock(other, { uploadId }), { code: "upload_id_used" });
  const kept = await db.settings.get(`saveAttempt:${uploadId}`);
  assert.doesNotMatch(JSON.stringify(kept), /450|4\.50|Milo/, "no cost and no name is kept with the attempt");
});

test("two tabs with the same file: the second one is told, also with a database of its own", async () => {
  await addItem("Milo");
  const read = await readStock(["Milo,10,4.50,"]);
  // A second tab: another connection to the same database.
  const tab = createShopDatabase(shopId);
  tab.deviceId = currentShopDatabase().deviceId;
  await tab.open();
  try {
    const now = Date.now();
    const results = await Promise.all([
      saveStock(read, { now }),
      saveStockUpload({ read, uploadId: createId(), arrivedOn: dayText(), now }, tab)
    ]);
    const [saved] = results.filter(({ ok }) => ok);
    assert.deepEqual(results.filter(({ ok }) => !ok), [{ ok: false, problem: { code: "same_file", uploadId: saved.uploadId, savedAt: now } }]);
    assert.equal((await itemNamed("Milo")).onHandMilli, 20_000);
  } finally {
    tab.close();
  }
});

test("the same file again: a code and the date, until the owner agreed to that one", async () => {
  await addItem("Milo");
  const now = Date.now() - 60_000;
  // The cost it has already, so the second time the rows still say the same.
  const first = await uploadStock(["Milo,10,4,"], { now });
  // Written another way, it is the same file.
  const again = await readStock(["  milo ,10.00,4.00,"]);
  const refused = { code: "same_file", uploadId: first.uploadId, savedAt: now };
  await assertNothingSaved(() => saveStock(again), refused);
  await assertNothingSaved(() => saveStock(again, { agreedUploadId: "another one" }), refused);
  const second = await saveStock(again, { agreedUploadId: first.uploadId });
  assert.equal(second.ok, true);
  assert.equal((await itemNamed("Milo")).onHandMilli, 30_000);
  // A second tab whose owner agreed to the first one only.
  await assertNothingSaved(() => saveStock(again, { agreedUploadId: first.uploadId }), { code: "same_file", uploadId: second.uploadId, savedAt: second.savedAt });
  assert.equal((await saveStock(await readStock(["Milo,11,4,"]))).ok, true, "another quantity is another file");
});

test("the same items file: found on the items it changed, before the list is checked again", async () => {
  await addItem("Milo");
  const read = await readRows("items", ["Milo,6,,,,", "Bread,5,,,,"]);
  const now = Date.now();
  const save = (more) => saveItemsUpload({ read, uploadId: createId(), ticked: allTicks(read), now, ...more });
  const first = await save();
  assert.equal(first.ok, true);
  await assertNothingSaved(() => save(), { code: "same_file", uploadId: first.uploadId, savedAt: now });
  await assertNothingSaved(() => save({ agreedUploadId: first.uploadId }), { code: "check_again", rows: [2, 3] });
});

// Every error of the last write of the save (the outbox), and what it is called.
async function withFailingWrite(fail, work) {
  const { outbox } = currentShopDatabase();
  outbox.bulkAdd = fail;
  try {
    return await work();
  } finally {
    delete outbox.bulkAdd;
  }
}

test("storage full, and any other error: a code of its own, and nothing is saved", async (t) => {
  await addItem("Milo");
  const errors = t.mock.method(console, "error", () => {});
  const quota = () => new Dexie.QuotaExceededError("full");
  const cases = [
    ["storage_full", quota()],
    ["storage_full", Object.assign(new Error("aborted"), { name: "AbortError", inner: quota() })],
    ["storage_full", new Dexie.BulkError("outbox.bulkAdd(): 1 of 2 operations failed", [quota()])],
    ["save_failed", new Error("something else")]
  ];
  for (const [code, error] of cases) {
    const failing = (work) => () => withFailingWrite(() => Dexie.Promise.reject(error), work);
    await assertNothingSaved(failing(() => uploadStock(["Milo,10,4.50,6"])), { code });
    await assertNothingSaved(failing(() => uploadItems(["Milo,6,4.50,,,", "Bread,5,4,7,,"])), { code });
  }
  assert.equal(errors.mock.callCount(), 2, "only the unknown error is written to the console");
});

test("the time limit: cancelled, nothing saved, and the same upload id can be tried again", async (t) => {
  await addItem("Milo");
  const read = await readStock(["Milo,10,4.50,"]);
  const uploadId = createId();
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (work, ms, ...rest) => real(work, ms === SAVE_TIMEOUT_MS ? 20 : ms, ...rest));
  // A write that never ends: it reads on until the transaction is cancelled, and then it fails.
  const slow = async () => { for (;;) await db.outbox.count(); };
  await assertNothingSaved(() => withFailingWrite(slow, () => saveStock(read, { uploadId })), { code: "save_timed_out" });
  t.mock.restoreAll();
  assert.equal((await saveStock(read, { uploadId })).ok, true);
  assert.equal((await itemNamed("Milo")).onHandMilli, 20_000);
});

test("only a file that was read, with an id, is saved", async (t) => {
  t.mock.method(console, "error", () => {});
  const read = await readRows("items", ["Bread,5,,,,"]);
  const failed = { code: "save_failed" };
  await assertNothingSaved(() => saveItemsUpload({ read, uploadId: "" }), failed);
  await assertNothingSaved(() => saveItemsUpload({ read: { ok: false, problem: { code: "no_rows" } }, uploadId: "a" }), failed);
  await assertNothingSaved(() => saveStockUpload({ read, uploadId: "a", arrivedOn: dayText() }), failed);
});
