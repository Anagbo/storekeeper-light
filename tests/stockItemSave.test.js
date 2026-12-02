import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { recordStockCount, recordStockIn } from "../src/db/stock.js";
import { cleanQuantityText, parseQuantityMilli, quantityText } from "../src/lib/quantity.js";

// Edit item (40) and New item (41): the item and its count are saved together, in one transaction.
beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

const on = (fields = {}) => ({ trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: null, ...fields });
const events = () => db.stockEvents.toArray();

test("typed quantities: whole numbers only, decimals for kg and litre, integers throughout", () => {
  assert.equal(parseQuantityMilli("", "piece"), null);
  assert.equal(parseQuantityMilli("3", "piece"), 3000);
  for (const unit of ["kg", "litre"]) assert.equal(parseQuantityMilli("2.5", unit), 2500);
  for (const unit of ["piece", "pack", "bag", "dozen", "bottle", "other"]) assert.ok(Number.isNaN(parseQuantityMilli("2.5", unit)));
  assert.equal(parseQuantityMilli("0.001", "kg"), 1);
  assert.ok(Number.isNaN(parseQuantityMilli("1.2345", "kg")));
  assert.equal(cleanQuantityText("2,5x", "kg"), "2.5");
  assert.equal(cleanQuantityText("12a", "piece"), "12");
  assert.equal(quantityText(2500), "2.5");
  assert.equal(quantityText(-1000), "");
});

test("a new item with counting on: the item and ONE count event", async () => {
  const item = await createProduct({ name: "Coffee", price: "3", stock: on({ unit: "kg", lowStockAtMilli: 5000, countedQuantityMilli: 2500 }) });
  assert.deepEqual([item.trackStock, item.unit, item.lowStockAtMilli, item.onHandMilli], [true, "kg", 5000, 2500]);
  const saved = await events();
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].kind, saved[0].countedQuantityMilli, saved[0].signedQuantityMilli], ["count", 2500, 2500]);
});

test("0 or empty writes no event; counting is still on", async () => {
  for (const [name, countedQuantityMilli] of [["A", 0], ["B", null]]) {
    const item = await createProduct({ name, stock: on({ countedQuantityMilli }) });
    assert.deepEqual([item.trackStock, item.onHandMilli], [true, 0]);
  }
  assert.deepEqual(await events(), []);
});

test("no stock input: exactly as before", async () => {
  const item = await createProduct({ name: "Soap", price: "4" });
  assert.equal(item.trackStock, false);
  assert.equal("lowStockAtMilli" in item, false);
  assert.equal("onHandMilli" in item, false);
  assert.deepEqual(await events(), []);
});

test("a later edit writes a count event for the difference; the same number writes none", async () => {
  const item = await createProduct({ name: "Coffee", stock: on({ countedQuantityMilli: 10000 }) });
  await updateProduct(item.id, { name: "Coffee", stock: on({ countedQuantityMilli: 10000 }) });
  assert.equal((await events()).length, 1);
  const edited = await updateProduct(item.id, { name: "Coffee", stock: on({ countedQuantityMilli: 7000 }) });
  assert.equal(edited.onHandMilli, 7000);
  assert.deepEqual((await events()).map((event) => event.signedQuantityMilli).sort((a, b) => a - b), [-3000, 10000]);
  await updateProduct(item.id, { name: "Coffee 2" });
  assert.deepEqual([(await db.products.get(item.id)).trackStock, (await events()).length], [true, 2], "a save without stock leaves it alone");
});

test("off keeps the history and the settings; on again works the number out from it", async () => {
  const item = await createProduct({ name: "Coffee", stock: on({ lowStockAtMilli: 2000, countedQuantityMilli: 10000 }) });
  const off = await updateProduct(item.id, { name: "Coffee", stock: { trackStock: false } });
  assert.deepEqual([off.trackStock, off.onHandMilli, off.lowStockAtMilli], [false, undefined, 2000]);
  assert.equal((await events()).length, 1);
  const again = await updateProduct(item.id, { name: "Coffee", stock: on({ lowStockAtMilli: 2000 }) });
  assert.equal(again.onHandMilli, 10000);
});

test("wrong quantities are refused before anything is saved", async () => {
  await assert.rejects(createProduct({ name: "A", stock: on({ countedQuantityMilli: 1500 }) }), TypeError);
  await assert.rejects(createProduct({ name: "A", stock: on({ lowStockAtMilli: -1 }) }), TypeError);
  assert.equal(await db.products.count(), 0);
});

test("the count fails: the item is not saved either; the item fails: no count is saved", async () => {
  const item = await createProduct({ name: "Bread", stock: on({ countedQuantityMilli: 4000 }) });
  const fail = () => { throw new Error("count failed"); };
  db.stockEvents.hook("creating", fail);
  try {
    await assert.rejects(createProduct({ name: "Coffee", stock: on({ countedQuantityMilli: 1000 }) }));
    await assert.rejects(updateProduct(item.id, { name: "Bread 2", stock: on({ countedQuantityMilli: 9000 }) }));
  } finally {
    db.stockEvents.hook("creating").unsubscribe(fail);
  }
  assert.deepEqual((await db.products.toArray()).map((product) => [product.name, product.onHandMilli]), [["Bread", 4000]]);
  await assert.rejects(createProduct({ name: "Bread", stock: on({ countedQuantityMilli: 1000 }) }), /already exists/);
  assert.equal((await events()).length, 1);
  assert.equal(await db.outbox.where("table").equals("stockEvents").count(), 1, "nothing extra is queued to sync");
});

test("a lower count keeps its reason on the same event, and only a known reason", async () => {
  const item = await createProduct({ name: "Coffee", stock: on() });
  await recordStockIn({ productId: item.id, quantityMilli: 5000 });
  const event = await recordStockCount({ productId: item.id, countedQuantityMilli: 3000, reason: "lost" });
  assert.deepEqual([event.kind, event.reason, event.signedQuantityMilli], ["count", "lost", -2000]);
  assert.equal((await db.products.get(item.id)).onHandMilli, 3000);
  assert.equal((await events()).length, 2);
  await assert.rejects(recordStockCount({ productId: item.id, countedQuantityMilli: 1000, reason: "stolen" }), TypeError);
});
