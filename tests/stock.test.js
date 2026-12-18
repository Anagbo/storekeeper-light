import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { STOCK_ADJUST_REASONS, STOCK_EVENT_KINDS, stockEventProblem } from "../src/utils/derivedStock.js";
import { recomputeOnHand, recordStockAdjust, recordStockCount, recordStockIn, reverseStockEvent, setTrackStock } from "../src/db/stock.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale } from "../src/db/debts.js";
import { getMeta } from "../src/db/meta.js";
import { product, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";
import { expectEnvelope } from "./helpers/envelope.js";

async function trackedItem(name = "Rice", fields = {}) {
  const item = product({ name, trackStock: true, updatedAt: 100, ...fields });
  await db.products.add(item);
  return item;
}

async function onHand(productId) {
  return (await db.products.get(productId)).onHandMilli;
}

// A sale of the item, as the sale writers save it, then the recompute they end with.
async function sell(item, quantityMilli) {
  await db.transactions.add(sale({ items: [saleLine({ productId: item.id, name: item.name, quantityMilli }, { saved: true })], amountPesewas: 500 }));
  await recomputeOnHand([item.id]);
}

async function expectConsistent() {
  const report = await checkLedgerConsistency();
  assert.deepEqual(report.issues, []);
}

// Data model 1F (target-data-model.md section 12): stock events and the derived on-hand.

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

test("a new item does not track stock and has no on-hand; an edit keeps it that way", async () => {
  const bread = await createProduct({ name: "Bread", pricePesewas: 500 });
  assert.equal(bread.trackStock, false);
  assert.equal("onHandMilli" in bread, false);
  const edited = await updateProduct(bread.id, { name: "Bread loaf", pricePesewas: 600 });
  assert.equal(edited.trackStock, false);
  assert.equal("onHandMilli" in edited, false);
});

test("stock events: three kinds, six adjustment reasons, and the builder makes valid ones", () => {
  assert.deepEqual(STOCK_EVENT_KINDS, ["in", "count", "adjust"]);
  assert.deepEqual(STOCK_ADJUST_REASONS, ["damaged", "lost", "expired", "own_use", "correction", "other"]);
  assert.equal(stockEventProblem(stockEvent({ quantity: 3 })), "");
  assert.equal(stockEventProblem(stockEvent({ kind: "adjust", quantity: -2 })), "");
  assert.equal(stockEventProblem(stockEvent({ kind: "adjust", quantity: -1, reason: "own_use" })), "", "the owner took it for own use");
  assert.equal(stockEventProblem(stockEvent({ kind: "count", countedQuantityMilli: 4000, signedQuantityMilli: 1000 })), "");
  assert.equal(stockEventProblem(stockEvent({ kind: "in", quantity: -1, reversalOf: "e-1" })), "", "a reversal has the opposite sign");
});

test("stock events: a bad event is named, never saved silently", () => {
  assert.notEqual(stockEventProblem(stockEvent({ productId: "" })), "");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "sale" })), "");
  assert.notEqual(stockEventProblem(stockEvent({ signedQuantityMilli: 1.5 })), "");
  assert.notEqual(stockEventProblem(stockEvent({ quantity: 0 })), "", "stock in must add something");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "count", signedQuantityMilli: 0 })), "", "a count needs its count");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "adjust", reason: "stolen" })), "");
  assert.notEqual(stockEventProblem(stockEvent({ kind: "adjust", signedQuantityMilli: 0 })), "");
  assert.notEqual(stockEventProblem(stockEvent({ unitCostPesewas: 2.5 })), "");
});

test("in, sale, count, adjust and reversal each give the right on-hand, and it equals the derived sum", async () => {
  const rice = await trackedItem();
  await recomputeOnHand([rice.id]);
  assert.equal(await onHand(rice.id), 0);

  const delivery = await recordStockIn({ productId: rice.id, quantityMilli: 10_000, unitCostPesewas: 900, note: " From Makola " });
  assert.equal(await onHand(rice.id), 10_000);
  assert.equal(delivery.kind, "in");
  assert.equal(delivery.note, "From Makola");
  assert.equal(delivery.unitCostPesewas, 900);
  expectEnvelope(delivery, await getMeta(), "event", "stock in");

  await sell(rice, 2_500);
  assert.equal(await onHand(rice.id), 7_500);

  const count = await recordStockCount({ productId: rice.id, countedQuantityMilli: 7_000 });
  assert.equal(count.countedQuantityMilli, 7_000);
  assert.equal(count.signedQuantityMilli, -500, "counted minus on-hand at that moment");
  assert.equal(await onHand(rice.id), 7_000);

  const spoilt = await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -1_000, reason: "damaged" });
  assert.equal(await onHand(rice.id), 6_000);

  const undo = await reverseStockEvent({ stockEventId: spoilt.id });
  assert.equal(undo.reversalOf, spoilt.id);
  assert.equal(undo.signedQuantityMilli, 1_000);
  assert.equal(await onHand(rice.id), 7_000);
  assert.deepEqual(await db.stockEvents.get(spoilt.id), spoilt, "the original stays as it was");
  await assert.rejects(reverseStockEvent({ stockEventId: spoilt.id }), /already undone/);
  await assert.rejects(reverseStockEvent({ stockEventId: undo.id }), /already undone/);

  // A sale after the count still counts: the sum stays valid.
  await sell(rice, 1_000);
  assert.equal(await onHand(rice.id), 6_000);

  const ownUse = await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -500, reason: "own_use" });
  assert.equal(ownUse.reason, "own_use");
  assert.equal(await onHand(rice.id), 5_500);
  await expectConsistent();
});

test("a cache write never moves updatedAt; turning stock on or off is an edit that does", async () => {
  const rice = await trackedItem();
  await recordStockIn({ productId: rice.id, quantityMilli: 3_000 });
  await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -1_000, reason: "lost" });
  await sell(rice, 500);
  const stored = await db.products.get(rice.id);
  assert.equal(stored.onHandMilli, 1_500);
  assert.equal(stored.updatedAt, 100);

  const sugar = await createProduct({ name: "Sugar", pricePesewas: 800 });
  const on = await setTrackStock(sugar.id, true);
  assert.equal(on.trackStock, true);
  assert.equal(on.onHandMilli, 0);
  assert.ok(on.updatedAt >= sugar.updatedAt);
  await recordStockIn({ productId: sugar.id, quantityMilli: 2_000 });
  const off = await setTrackStock(sugar.id, false);
  assert.equal(off.trackStock, false);
  assert.equal("onHandMilli" in off, false, "an item that is not tracked shows no stock");
  const again = await setTrackStock(sugar.id, true);
  assert.equal(again.onHandMilli, 2_000, "the events count again when stock is turned back on");
});

test("an item that is not tracked is never touched: no stock events, no on-hand, even after a recompute", async () => {
  const bread = product({ name: "Bread" });
  await db.products.add(bread);
  await assert.rejects(recordStockIn({ productId: bread.id, quantityMilli: 1_000 }), /Turn on stock/);
  await db.transactions.add(sale({ items: [saleLine({ productId: bread.id, quantity: 2 }, { saved: true })] }));
  await recomputeOnHand([bread.id]);
  await recomputeOnHand();
  assert.deepEqual(await db.products.get(bread.id), bread);
  assert.equal(await db.stockEvents.count(), 0);
  await expectConsistent();
});

test("two items stay independent", async () => {
  const rice = await trackedItem("Rice");
  const oil = await trackedItem("Oil", { unit: "litre" });
  await recordStockIn({ productId: rice.id, quantityMilli: 5_000 });
  await recordStockIn({ productId: oil.id, quantityMilli: 2_500 });
  await sell(rice, 1_000);
  await recordStockCount({ productId: oil.id, countedQuantityMilli: 2_000 });
  assert.equal(await onHand(rice.id), 4_000);
  assert.equal(await onHand(oil.id), 2_000);
  await expectConsistent();
});

test("the consistency check finds a cache that does not equal the derived sum, and stock on an untracked item", async () => {
  const rice = await trackedItem();
  await recordStockIn({ productId: rice.id, quantityMilli: 5_000 });
  await db.products.update(rice.id, { onHandMilli: 9_000 });
  await db.products.add(product({ name: "Bread", onHandMilli: 1_000 }));
  await db.stockEvents.add(stockEvent({ productId: "no-such-item" }));
  const codes = (await checkLedgerConsistency()).issues.map((issue) => issue.code).sort();
  assert.deepEqual(codes, ["missing_reference", "stock_on_hand_mismatch", "untracked_stock"]);
});

function savedLines(transaction) {
  return JSON.parse(transaction.items_json);
}

test("a sale of a tracked item keeps the stock it saw; a sale below zero is saved and flagged, never blocked", async () => {
  const rice = await trackedItem("Rice", { defaultPricePesewas: 500 });
  const bread = product({ name: "Bread", defaultPricePesewas: 300 });
  await db.products.add(bread);
  await recordStockIn({ productId: rice.id, quantityMilli: 3_000 });

  const first = await recordCashSale({
    amountPesewas: 1_300,
    saleItems: [
      saleLine({ productId: rice.id, name: "Rice", quantity: 2, unitPricePesewas: 500 }),
      saleLine({ productId: bread.id, name: "Bread", quantity: 1, unitPricePesewas: 300 })
    ]
  });
  const [riceLine, breadLine] = savedLines(first);
  assert.equal(riceLine.stockBeforeMilli, 3_000);
  assert.equal(riceLine.soldBelowZero, false);
  assert.equal(breadLine.stockBeforeMilli, null, "an item that is not tracked saves an explicit null (contract section 12)");
  assert.equal("stockBeforeMilli" in breadLine, true);
  assert.equal("soldBelowZero" in breadLine, false, "the contract is silent on soldBelowZero for an untracked item");
  assert.equal(await onHand(rice.id), 1_000);

  // Two more with only one left: saved as asked, flagged, and the on-hand goes below zero.
  const second = await recordCashSale({ amountPesewas: 1_000, saleItems: [saleLine({ productId: rice.id, name: "Rice", quantity: 2, unitPricePesewas: 500 })] });
  const [belowZero] = savedLines(second);
  assert.equal(belowZero.quantityMilli, 2_000);
  assert.equal(belowZero.stockBeforeMilli, 1_000);
  assert.equal(belowZero.soldBelowZero, true);
  assert.equal(second.amountPesewas, 1_000);
  assert.equal(await onHand(rice.id), -1_000);
  assert.equal((await db.products.get(rice.id)).updatedAt, 100);
  await expectConsistent();
});

test("a credit sale of a tracked item does the same; two lines of one item see what the first left", async () => {
  const rice = await trackedItem("Rice", { defaultPricePesewas: 500 });
  await recordStockIn({ productId: rice.id, quantityMilli: 3_000 });
  const { saleTransaction } = await recordCreditSale({
    name: "Ama",
    amountPesewas: 2_500,
    saleItems: [
      saleLine({ productId: rice.id, name: "Rice", quantity: 2, unitPricePesewas: 500 }),
      saleLine({ productId: rice.id, name: "Rice", quantity: 3, unitPricePesewas: 500 })
    ]
  });
  const lines = savedLines(saleTransaction);
  assert.deepEqual(lines.map((line) => [line.stockBeforeMilli, line.soldBelowZero]), [[3_000, false], [1_000, true]]);
  assert.equal(await onHand(rice.id), -2_000);
  await expectConsistent();
});

test("a sale with no tracked item saves stockBeforeMilli: null and no soldBelowZero; a keypad line is unchanged", async () => {
  const bread = await createProduct({ name: "Bread", pricePesewas: 300 });
  const saved = await recordCashSale({
    amountPesewas: 800,
    saleItems: [
      saleLine({ productId: bread.id, name: "Bread", quantity: 2, unitPricePesewas: 300 }),
      saleLine({ productId: null, name: "Other amount", quantity: 1, unitPricePesewas: 200 })
    ]
  });
  const [line, keypadLine] = savedLines(saved);
  assert.equal(line.stockBeforeMilli, null);
  assert.equal("stockBeforeMilli" in line, true);
  assert.equal("soldBelowZero" in line, false);
  assert.equal("stockBeforeMilli" in keypadLine, false, "a line with no item has no stock to report");
  assert.equal("onHandMilli" in await db.products.get(bread.id), false);
  assert.equal(await db.stockEvents.count(), 0);
});

test("an old sale line of a tracked item without stockBeforeMilli still counts in the on-hand", async () => {
  const rice = await trackedItem();
  await recordStockIn({ productId: rice.id, quantityMilli: 5_000 });
  const oldLine = saleLine({ productId: rice.id, name: "Rice", quantityMilli: 2_000 }, { saved: true });
  assert.equal("stockBeforeMilli" in oldLine, false);
  await db.transactions.add(sale({ items: [oldLine], amountPesewas: 1_000 }));
  await db.products.update(rice.id, { onHandMilli: undefined });
  await recomputeOnHand([rice.id]);
  assert.equal(await onHand(rice.id), 3_000);
  await expectConsistent();
});

test("a stock rebuild excludes a sale reversed in a later batch", async () => {
  const rice = await trackedItem();
  await recordStockIn({ productId: rice.id, quantityMilli: 5_000 });
  const line = saleLine({ productId: rice.id, name: "Rice", quantityMilli: 2_000 }, { saved: true });
  const recordedSale = sale({ items: [line], amountPesewas: 1_000 });
  await db.transactions.bulkAdd([
    { ...recordedSale, id: "a-sale" },
    { ...recordedSale, id: "b-sale" },
    ...Array.from({ length: 500 }, (_, index) => ({ id: `m-${index}`, type: "expense" })),
    saleReversal({ ...recordedSale, id: "a-sale" }, { id: "z-reversal" })
  ]);

  await recomputeOnHand();

  assert.equal(await onHand(rice.id), 3_000);
});

test("a sale with a missing stock cache rebuilds it and an idempotent retry deducts stock once", async () => {
  const rice = await trackedItem();
  await recordStockIn({ productId: rice.id, quantityMilli: 5_000 });
  const line = saleLine({ productId: rice.id, name: "Rice", quantity: 1, unitPricePesewas: 500 });
  await db.transactions.add(sale({ items: [line], amountPesewas: 500 }));
  await db.products.update(rice.id, { onHandMilli: undefined });

  const details = { amountPesewas: 500, saleItems: [line], attemptId: "missing-stock-cache" };
  const saved = await recordCashSale(details);
  const retried = await recordCashSale(details);

  assert.equal(retried.id, saved.id);
  assert.equal(savedLines(saved)[0].stockBeforeMilli, 4_000);
  assert.equal(await onHand(rice.id), 3_000);
  await expectConsistent();
});
