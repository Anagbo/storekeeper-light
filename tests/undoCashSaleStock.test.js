import "fake-indexeddb/auto";
import { useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { addEvent } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { ON_HAND_RECOUNT_KEY, productIdsOfLines, recomputeOnHand, recordStockCount, recordStockCounts, recordStockIn, setTrackStock } from "../src/db/stock.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { product, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";

// V2-6 run 1 (rules_global.undo_cash_sale points 2, 5 and 11): the stock sees the reversal of a cash sale.
// These tests make the record by hand, without the guards of the app's own save (undoCashSale, tested in
// undoCashSale.test.js): the reversal and the recount of the sale's items, in one transaction, and never a
// stock event.

const TABLES = ["transactions", "payments", "debts", "customers", "products", "suppliers", "reminders", "signatures", "stockEvents"];

beforeEach(async () => {
  await closeShop();
  await useTestShop();
  await Promise.all([...TABLES, "outbox"].map((name) => db.table(name).clear()));
});
after(async () => {
  await closeShop();
  db.close();
});

async function stockedItem(name, quantityMilli, fields = {}) {
  const item = product({ name, trackStock: true, defaultPricePesewas: 500, updatedAt: 100, ...fields });
  await db.products.add(item);
  await recordStockIn({ productId: item.id, quantityMilli });
  return item;
}

const onHand = async (item) => (await db.products.get(item.id)).onHandMilli;

// Sells [item, quantityMilli] pairs, each its own line, with the app's own writer.
async function sell(...pairs) {
  const saleItems = pairs.map(([item, quantityMilli]) =>
    saleLine({ productId: item.id, name: item.name, unit: item.unit, quantityMilli, unitPricePesewas: 500 }, { saved: true }));
  return recordCashSale({ amountPesewas: saleItems.reduce((sum, line) => sum + line.total_amount, 0), saleItems });
}

async function undo(original) {
  await db.transaction("rw", db.transactions, db.products, db.stockEvents, async () => {
    await addEvent(db.transactions, saleReversal(original));
    await recomputeOnHand(productIdsOfLines(JSON.parse(original.items_json)));
  });
}

async function expectConsistent() {
  assert.deepEqual((await checkLedgerConsistency()).issues, []);
}

test("whole and decimal quantities come back exactly, with no stock event", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const sugar = await stockedItem("Sugar", 7_500, { unit: "kg" });
  const events = await db.stockEvents.count();
  const kept = await sell([bread, 1_000]);
  const undone = await sell([bread, 3_000], [sugar, 1_250]);
  assert.deepEqual([await onHand(bread), await onHand(sugar)], [6_000, 6_250]);

  await undo(undone);

  assert.deepEqual([await onHand(bread), await onHand(sugar)], [9_000, 7_500]);
  assert.equal(await db.stockEvents.count(), events, "the reversal alone gives the stock back");
  assert.ok(await db.transactions.get(kept.id));
  assert.deepEqual(await db.transactions.get(undone.id), undone, "the sale record is not changed");
  await expectConsistent();
});

test("two lines of one item both come back", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const undone = await sell([bread, 2_000], [bread, 3_000]);
  assert.equal(await onHand(bread), 5_000);
  await undo(undone);
  assert.equal(await onHand(bread), 10_000);
  await expectConsistent();
});

test("counting off: the item gets no on-hand, and counting turned on again leaves the undone sale out", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const undone = await sell([bread, 4_000]);
  await setTrackStock(bread.id, false);
  await undo(undone);
  assert.equal(await onHand(bread), undefined);
  await expectConsistent();
  await setTrackStock(bread.id, true);
  assert.equal(await onHand(bread), 10_000);
  await expectConsistent();
});

test("a deleted item is corrected too", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const undone = await sell([bread, 4_000]);
  await db.products.update(bread.id, { deletedAt: Date.now() });
  await undo(undone);
  assert.equal(await onHand(bread), 10_000);
  await expectConsistent();
});

test("a count before the undo stays, and the undone quantity is added to it", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const undone = await sell([bread, 3_000]);
  const count = await recordStockCount({ productId: bread.id, countedQuantityMilli: 6_000 });
  assert.equal(count.signedQuantityMilli, -1_000);
  await undo(undone);
  assert.equal(await onHand(bread), 9_000);
  await expectConsistent();
});

test("a count after the undo saves its difference from the right on-hand", async () => {
  const bread = await stockedItem("Bread", 10_000);
  await undo(await sell([bread, 3_000]));
  // Count stock (81): the same number as on hand writes nothing.
  assert.deepEqual(await recordStockCounts({ counts: [{ productId: bread.id, countedQuantityMilli: 10_000 }] }), []);
  const [count] = await recordStockCounts({ counts: [{ productId: bread.id, countedQuantityMilli: 8_000 }] });
  assert.equal(count.signedQuantityMilli, -2_000);
  assert.equal(await onHand(bread), 8_000);
  await expectConsistent();
});

test("a backup restore works out the stock without the undone sale", async () => {
  const bread = await stockedItem("Bread", 10_000);
  await sell([bread, 1_000]);
  await undo(await sell([bread, 3_000]));
  const backup = await buildBackup();
  backup.data.products = backup.data.products.map((item) => ({ ...item, onHandMilli: 6_000 }));
  await Promise.all(TABLES.map((name) => db.table(name).clear()));

  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });

  assert.equal(await db.transactions.where("type").equals("income_reversal").count(), 1);
  assert.equal(await onHand(bread), 9_000);
  await expectConsistent();
});

test("two reversals of one sale count once", async () => {
  const bread = await stockedItem("Bread", 10_000);
  const undone = await sell([bread, 3_000]);
  await undo(undone);
  await undo(undone);
  assert.equal(await db.transactions.where("type").equals("income_reversal").count(), 2);
  assert.equal(await onHand(bread), 10_000);
  await recomputeOnHand();
  assert.equal(await onHand(bread), 10_000);
  await expectConsistent();
});

test("a reversal that names no sale on this phone leaves the stock as it is", async () => {
  const bread = await stockedItem("Bread", 10_000);
  await sell([bread, 3_000]);
  await addEvent(db.transactions, saleReversal(sale()));
  await recomputeOnHand();
  assert.equal(await onHand(bread), 7_000);
});

test("a reversal without customer or debt saves and is queued; one with a debt and no customer throws", async () => {
  const original = await sell([await stockedItem("Bread", 10_000), 1_000]);
  const reversal = saleReversal(original);
  await addEvent(db.transactions, reversal);
  const saved = await db.transactions.get(reversal.id);
  assert.equal("customerId" in saved, false);
  assert.equal("debtId" in saved, false);
  assert.equal(await db.outbox.where("recordId").equals(reversal.id).count(), 1);

  await assert.rejects(addEvent(db.transactions, saleReversal(original, { debtId: "d1" })), /customerId/);
  assert.equal(await db.transactions.where("type").equals("income_reversal").count(), 1);
});

// A phone that already holds a reversal, as the version before this one left it: the cache too low and no
// flag. The shop is left closed.
async function phoneBeforeUpdate() {
  const shop = await createShop("Ama Stores");
  await openShop(shop.id);
  const bread = product({ name: "Bread", trackStock: true, onHandMilli: 7_000, updatedAt: 100 });
  const gone = product({ name: "Milo", trackStock: true, onHandMilli: 1_000, updatedAt: 100, deletedAt: 200 });
  const uncounted = product({ name: "Soap", updatedAt: 100 });
  const undone = sale({ items: [bread, gone].map((item) => saleLine({ productId: item.id, name: item.name, quantityMilli: 3_000 }, { saved: true })) });
  await db.products.bulkAdd([bread, gone, uncounted]);
  await db.stockEvents.bulkAdd([stockEvent({ productId: bread.id, quantity: 10 }), stockEvent({ productId: gone.id, quantity: 4 })]);
  await db.transactions.bulkAdd([undone, saleReversal(undone)]);
  await db.meta.delete(ON_HAND_RECOUNT_KEY);
  await closeShop();
  return { shop, bread, gone, uncounted };
}

test("the first start after the update counts every counted item again, once", async () => {
  const { shop, bread, gone, uncounted } = await phoneBeforeUpdate();

  await openShop(shop.id);
  assert.deepEqual([await onHand(bread), await onHand(gone), await onHand(uncounted)], [10_000, 4_000, undefined]);
  assert.equal((await db.products.get(bread.id)).updatedAt, 100, "a cache write, not an edit");
  assert.equal(await db.outbox.where("table").equals("products").count(), 0, "nothing is sent");
  assert.ok(await db.meta.get(ON_HAND_RECOUNT_KEY));

  // A value only a second recount would change.
  await db.products.update(bread.id, { onHandMilli: 1 });
  await closeShop();
  await openShop(shop.id);
  assert.equal(await onHand(bread), 1, "the next start does not count again");
});

test("a recount that does not finish leaves no flag and no half result; the shop opens and the next start counts again", async (t) => {
  const { shop, bread, gone } = await phoneBeforeUpdate();
  // Too large to total: the recount throws part way.
  const broken = sale({ items: [1, 2].map(() => saleLine({ productId: gone.id, quantityMilli: Number.MAX_SAFE_INTEGER, unitPricePesewas: 0 })) });
  await openShop(shop.id);
  await db.products.update(bread.id, { onHandMilli: 7_000 });
  await db.transactions.add(broken);
  await db.meta.delete(ON_HAND_RECOUNT_KEY);
  await closeShop();

  const warn = t.mock.method(console, "warn", () => {});
  await openShop(shop.id);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(await onHand(bread), 7_000);
  assert.equal(await db.meta.get(ON_HAND_RECOUNT_KEY), undefined);

  await db.transactions.delete(broken.id);
  await closeShop();
  await openShop(shop.id);
  assert.equal(await onHand(bread), 10_000);
  assert.ok(await db.meta.get(ON_HAND_RECOUNT_KEY));
});
