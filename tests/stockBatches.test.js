import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSaleReversals, deriveOnHand } from "../src/utils/derivedStock.js";
import { allocateStockBatches, collectSaleLines } from "../src/utils/stockBatches.js";
import { productIdFor, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";

// rules_global.batch_engine point 13: one test per row of the worked examples (agent-handoff/
// batch-engine-report.md, Q3) with exactly its numbers. Quantities in units, money in pesewas, price 500
// unless given. Ids are fixed, in the order the records are written.
const ITEM = productIdFor(1);
const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
const milli = (units) => Math.round(units * 1000);

function shop({ unit = "piece", price = 500, cost } = {}) {
  let nextId = 100;
  const id = () => productIdFor(nextId++);
  const stockEvents = [];
  const transactions = [];
  const stock = (createdAt, units, fields) => {
    const event = stockEvent({ id: id(), productId: ITEM, signedQuantityMilli: milli(units), createdAt, ...fields });
    stockEvents.push(event);
    return event;
  };
  const self = {
    unit,
    stockEvents,
    transactions,
    delivery: (createdAt, units, unitCostPesewas, fields = {}) =>
      stock(createdAt, units, { kind: "in", ...(unitCostPesewas !== undefined && { unitCostPesewas }), ...fields }),
    // signed: the plus or minus the event carries; counted: the number the owner typed.
    count: (createdAt, signed, counted, fields = {}) =>
      stock(createdAt, signed, { kind: "count", countedQuantityMilli: milli(counted), ...fields }),
    sell: (createdAt, units, fields = {}) => {
      const line = saleLine({ productId: ITEM, quantityMilli: milli(units), unit: self.unit, unitPricePesewas: price, ...(cost !== undefined && { cost }), ...fields }, { saved: true });
      const record = sale({ id: id(), items: [line], amountPesewas: line.total_amount, createdAt });
      transactions.push(record);
      return record;
    },
    undo: (original, createdAt) => transactions.push(saleReversal(original, { id: id(), createdAt })),
    run: () => {
      const result = allocateStockBatches({
        productId: ITEM,
        unit: self.unit,
        stockEvents,
        saleLines: collectSaleLines(new Map(), transactions, [ITEM]).get(ITEM),
        reversedSaleIds: collectSaleReversals(transactions)
      });
      // On hand is also worked out by the code the app uses, so no example can drift from it.
      assert.equal(result.onHandMilli, deriveOnHand({ productIds: [ITEM], stockEvents, transactions }).get(ITEM), "on hand");
      return result;
    }
  };
  return self;
}

function has(actual, expected, label) {
  assert.ok(actual, `${label} exists`);
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, actual[key]])), expected, label);
}
const EMPTY = { soldMilli: 0, outstandingMilli: 0, salesPesewas: 0, costPesewas: 0, profitPesewas: 0 };

test("1: a sale across two batches", () => {
  const s = shop();
  s.delivery(at(1), 10, 300);
  s.delivery(at(2), 10, 350);
  s.sell(at(3), 7);
  const first = s.run().batches[0];
  s.sell(at(5), 5);
  const result = s.run();
  const [a, b] = result.batches;
  assert.deepEqual([a.soldMilli - first.soldMilli, a.salesPesewas - first.salesPesewas], [3_000, 1_500], "the second sale from A");
  has(a, {
    soldMilli: 10_000, salesPesewas: 5_000, costOfSoldPesewas: 3_000, profitPesewas: 2_000, leftMilli: 0, soldOutBy: "sale", soldOutAt: at(5),
    firstSaleAt: at(3), lastSaleAt: at(5), daysToSellOut: 4, daysSelling: 2
  }, "A");
  has(b, {
    soldMilli: 2_000, salesPesewas: 1_000, costOfSoldPesewas: 700, profitPesewas: 300, leftMilli: 8_000, soldOutAt: null, soldOutBy: null,
    daysToSellOut: null, daysSelling: 0
  }, "B");
  has(result, {
    onHandMilli: 8_000, leftMilli: 8_000, soldMilli: 12_000, lostMilli: 0, costedSoldMilli: 12_000, profitPesewas: 2_300,
    unitChanged: false, unassigned: EMPTY, before: EMPTY
  }, "item");
});

test("2: decimals and the remainder (kg)", () => {
  const s = shop({ unit: "kg", price: 333 });
  s.delivery(at(1), 1, 200);
  s.delivery(at(2), 5, 250);
  s.sell(at(3), 1.5);
  const { batches: [a, b], onHandMilli } = s.run();
  has(a, { salesPesewas: 333, profitPesewas: 133 }, "A");
  has(b, { salesPesewas: 167, costOfSoldPesewas: 125, profitPesewas: 42, leftMilli: 4_500 }, "B");
  assert.equal(onHandMilli, 4_500);
});

test("2b: litres", () => {
  const s = shop({ unit: "litre", price: 650 });
  s.delivery(at(1), 2.5, 400);
  s.delivery(at(2), 5, 420);
  s.sell(at(3), 0.75);
  assert.equal(s.run().batches[0].salesPesewas, 488);
  s.sell(at(4), 2);
  const { batches: [a, b], onHandMilli } = s.run();
  has(a, { soldMilli: 2_500, salesPesewas: 488 + 1_137, profitPesewas: 625 }, "A");
  has(b, { soldMilli: 250, salesPesewas: 163, costOfSoldPesewas: 105, profitPesewas: 58, leftMilli: 4_750 }, "B");
  assert.equal(onHandMilli, 4_750);
});

function soldTooMuch() {
  const s = shop({ cost: 300 });
  s.delivery(at(1), 5, 300);
  s.sell(at(2), 8);
  return s;
}

test("3: sold more than recorded", () => {
  const result = soldTooMuch().run();
  has(result.batches[0], { soldMilli: 5_000, salesPesewas: 2_500, profitPesewas: 1_000 }, "A");
  assert.deepEqual(result.unassigned, { soldMilli: 3_000, outstandingMilli: 3_000, salesPesewas: 1_500, costPesewas: 900, profitPesewas: 600 });
  has(result, { onHandMilli: -3_000, soldMilli: 8_000, costedSoldMilli: 5_000, profitPesewas: 1_000 }, "item");
});

test("4: then a delivery covers what was sold before it (D2)", () => {
  const s = soldTooMuch();
  s.delivery(at(4), 10, 320);
  const result = s.run();
  has(result.batches[1], {
    soldMilli: 3_000, salesPesewas: 1_500, costOfSoldPesewas: 960, profitPesewas: 540, leftMilli: 7_000, soldBeforeArrivalMilli: 3_000,
    firstSaleAt: at(2)
  }, "B");
  assert.deepEqual(result.unassigned, EMPTY);
  assert.equal(result.onHandMilli, 7_000);
});

test("4, the whole delivery was already sold: sold out at the time of that sale, 0 days", () => {
  const s = soldTooMuch();
  s.delivery(at(4), 2, 320);
  const result = s.run();
  has(result.batches[1], { leftMilli: 0, soldOutAt: at(2), soldOutBy: "sale", lastSaleAt: at(2), daysToSellOut: 0 }, "B");
  assert.deepEqual(result.unassigned, { soldMilli: 1_000, outstandingMilli: 1_000, salesPesewas: 500, costPesewas: 300, profitPesewas: 200 });
});

test("5: a count finds more", () => {
  const s = shop();
  s.delivery(at(1), 10, 300);
  s.sell(at(2), 4);
  const found = s.count(at(3), 3, 9);
  let result = s.run();
  assert.equal(result.batches[0].leftMilli, 6_000);
  has(result.batches[1], { id: found.id, source: "found", quantityMilli: 3_000, unitCostPesewas: null }, "found");
  assert.equal(result.onHandMilli, 9_000);
  const earlierSales = result.batches[0].salesPesewas;
  s.sell(at(4), 8);
  result = s.run();
  assert.equal(result.batches[0].salesPesewas - earlierSales, 3_000);
  has(result.batches[1], { soldMilli: 2_000, salesPesewas: 1_000, costOfSoldPesewas: null, profitPesewas: null, lossCostPesewas: null }, "found");
  has(result, { onHandMilli: 1_000, soldMilli: 12_000, costedSoldMilli: 10_000 }, "item");
});

test("5b: the same after overselling, the shortage is repaid first (D3)", () => {
  const s = shop({ cost: 300 });
  s.delivery(at(1), 10, 300);
  s.sell(at(2), 13);
  s.count(at(3), 8, 5);
  const result = s.run();
  has(result.batches[1], { source: "found", quantityMilli: 5_000, leftMilli: 5_000, soldMilli: 0 }, "found");
  has(result.unassigned, { soldMilli: 3_000, outstandingMilli: 0, salesPesewas: 1_500 }, "unassigned");
  assert.equal(result.onHandMilli, 5_000);
});

test("6: a count finds less, Damaged", () => {
  const s = shop();
  s.delivery(at(1), 10, 300);
  s.delivery(at(2), 10, 350);
  s.sell(at(3), 7);
  s.count(at(4), -2, 11, { reason: "damaged" });
  let result = s.run();
  has(result.batches[0], { lostMilli: 2_000, lostByReason: { damaged: 2_000 }, lossCostPesewas: 600, leftMilli: 1_000 }, "A");
  assert.equal(result.onHandMilli, 11_000);
  s.sell(at(5), 3);
  result = s.run();
  has(result.batches[0], { soldMilli: 8_000, salesPesewas: 4_000, profitPesewas: 1_600, lossCostPesewas: 600, soldOutBy: "sale" }, "A");
  has(result.batches[1], { soldMilli: 2_000, salesPesewas: 1_000, leftMilli: 8_000 }, "B");
  has(result, { onHandMilli: 8_000, lostMilli: 2_000 }, "item");
});

test("7: an undone sale never happened; nothing goes back to the batches it took from (D1)", () => {
  const s = shop();
  s.delivery(at(1), 10, 300);
  s.delivery(at(2), 10, 350);
  const first = s.sell(at(3), 8);
  s.sell(at(4), 5);
  assert.deepEqual(s.run().batches.map((batch) => batch.leftMilli), [0, 7_000]);
  s.undo(first, at(4, 11));
  const result = s.run();
  assert.deepEqual(result.batches.map((batch) => batch.leftMilli), [5_000, 10_000]);
  has(result, { onHandMilli: 15_000, soldMilli: 5_000 }, "item");
});

test("8: counting switched on after sales (D3)", () => {
  const s = shop({ cost: 300 });
  s.sell(at(1), 5);
  s.count(at(2), 15, 10, { opening: true, unitCostPesewas: 300 });
  s.sell(at(3), 4);
  const result = s.run();
  assert.equal(result.batches.length, 1);
  has(result.batches[0], { source: "opening", quantityMilli: 10_000, leftMilli: 6_000, unitCostPesewas: 300 }, "opening");
  assert.deepEqual(result.before, { soldMilli: 5_000, outstandingMilli: 0, salesPesewas: 2_500, costPesewas: 1_500, profitPesewas: 1_000 });
  assert.equal(result.onHandMilli, 6_000);
});

function switchedOnWithoutNumber() {
  const s = shop();
  s.sell(at(1), 5);
  s.delivery(at(2), 20, 300);
  s.sell(at(3), 2);
  return s;
}

test("8b: switched on, no number typed", () => {
  const s = switchedOnWithoutNumber();
  let result = s.run();
  assert.equal(result.batches[0].leftMilli, 18_000);
  has(result.before, { soldMilli: 5_000, outstandingMilli: 5_000 }, "before");
  assert.equal(result.onHandMilli, 13_000);
  s.count(at(4), 5, 18);
  result = s.run();
  assert.equal(result.batches.length, 1, "nothing was found");
  has(result.before, { soldMilli: 5_000, outstandingMilli: 0 }, "before");
  has(result, { onHandMilli: 18_000, lostMilli: 0 }, "item");
});

test("8b, the count agrees, is lower, or repays a part: the open part of before is a loss", () => {
  for (const [signed, counted, lost] of [[0, 13, 5_000], [-2, 11, 7_000], [3, 16, 2_000]]) {
    const s = switchedOnWithoutNumber();
    s.count(at(4), signed, counted);
    const result = s.run();
    has(result.batches[0], { lostMilli: lost, lostByReason: { none: lost }, leftMilli: milli(counted) }, `count ${counted}`);
    has(result.before, { soldMilli: 5_000, outstandingMilli: 0 }, `count ${counted}`);
    assert.equal(result.onHandMilli, milli(counted));
  }
});

test("9: a delivery recorded late", () => {
  const s = shop();
  const a = s.delivery(at(1), 10, 300);
  const c = s.delivery(at(5), 10, 350);
  s.sell(at(6), 8);
  s.sell(at(7), 6);
  const earlier = s.run();
  has(earlier.batches[0], { id: a.id, soldMilli: 10_000 }, "A before");
  has(earlier.batches[1], { id: c.id, soldMilli: 4_000, profitPesewas: 600, leftMilli: 6_000 }, "C before");
  assert.equal(earlier.onHandMilli, 6_000);
  const l = s.delivery(at(8), 10, 320, { arrivedAt: at(3, 0) });
  const result = s.run();
  assert.deepEqual(result.batches.map((batch) => batch.id), [a.id, l.id, c.id]);
  assert.deepEqual(result.batches[0], earlier.batches[0], "A keeps its figures");
  has(result.batches[1], { arrivedAt: at(3, 0), recordedAt: at(8), soldMilli: 4_000, profitPesewas: 720, leftMilli: 6_000, countedBeforeRecorded: false }, "L");
  has(result.batches[2], { soldMilli: 0, leftMilli: 10_000 }, "C");
  assert.equal(result.onHandMilli, 16_000);
});

test("10: a stock event reversed", () => {
  const s = shop();
  s.delivery(at(1), 10, 300);
  const b = s.delivery(at(2), 10, 350);
  s.delivery(at(3), -10, undefined, { reversalOf: b.id });
  s.sell(at(4), 12);
  const result = s.run();
  assert.equal(result.batches.length, 1);
  has(result.batches[0], { soldMilli: 10_000, lostMilli: 0 }, "A");
  has(result.unassigned, { soldMilli: 2_000, outstandingMilli: 2_000, costPesewas: null, profitPesewas: null }, "unassigned");
  assert.equal(result.onHandMilli, -2_000);
});

test("10, a reversal whose original is not here, and a second reversal, are used by their sign", () => {
  const missing = shop();
  missing.delivery(at(1), 10, 300);
  missing.delivery(at(2), -4, undefined, { reversalOf: productIdFor(9) });
  has(missing.run(), { onHandMilli: 6_000, lostMilli: 4_000 }, "missing original");

  const twice = shop();
  twice.delivery(at(1), 10, 300);
  const b = twice.delivery(at(2), 3, 350);
  twice.delivery(at(3), -3, undefined, { reversalOf: b.id });
  twice.delivery(at(3), -3, undefined, { reversalOf: b.id });
  has(twice.run(), { onHandMilli: 7_000, lostMilli: 3_000 }, "reversed on two phones");
});

test("11: the unit changed", () => {
  const s = shop({ unit: "bag" });
  s.count(at(1), 10, 10, { opening: true });
  s.sell(at(2), 2);
  assert.equal(s.run().unitChanged, false);
  s.unit = "kg";
  s.delivery(at(3), 50, 300);
  s.sell(at(4), 3);
  const result = s.run();
  assert.equal(result.unitChanged, true);
  assert.deepEqual(result.batches.map((batch) => batch.leftMilli), [5_000, 50_000]);
  assert.equal(result.onHandMilli, 55_000);
});

test("12: a deleted item gives the same result, an item made again starts empty", () => {
  // Deleting touches the item only; its events and sales stay and the engine never asks for the item.
  const s = soldTooMuch();
  s.delivery(at(4), 10, 320);
  const lines = collectSaleLines(new Map(), s.transactions, null);
  const input = { unit: "piece", stockEvents: s.stockEvents, reversedSaleIds: new Set() };
  assert.deepEqual(allocateStockBatches({ ...input, productId: ITEM, saleLines: lines.get(ITEM) }), s.run());
  assert.deepEqual(allocateStockBatches({ ...input, productId: productIdFor(2), saleLines: lines.get(productIdFor(2)) }), {
    productId: productIdFor(2), unit: "piece", unitChanged: false, batches: [], soldMilli: 0, lostMilli: 0, leftMilli: 0, onHandMilli: 0,
    lastSaleAt: null, unassigned: EMPTY, before: EMPTY, costedSoldMilli: 0, profitPesewas: null
  });
});

test("equal times: a batch comes before a sale, then ids decide, whatever order the records come in", () => {
  const s = shop();
  s.sell(at(1), 3);
  const a = s.delivery(at(1), 2, 300);
  const b = s.delivery(at(1), 2, 350);
  const result = s.run();
  assert.deepEqual(result.batches.map((batch) => [batch.id, batch.soldMilli]), [[a.id, 2_000], [b.id, 1_000]]);
  assert.equal(result.before.soldMilli, 0);
  s.stockEvents.reverse();
  assert.deepEqual(s.run(), result);
});

test("equal times: two lines of one sale go in line order", () => {
  const line = (unitPricePesewas) => saleLine({ productId: ITEM, unitPricePesewas }, { saved: true });
  const record = sale({ id: productIdFor(50), items: [line(700), line(400)], createdAt: at(2) });
  const saleLines = collectSaleLines(new Map(), [record]).get(ITEM);
  const stockEvents = [
    stockEvent({ id: productIdFor(51), quantity: 1, createdAt: at(1) }),
    stockEvent({ id: productIdFor(52), quantity: 1, createdAt: at(1, 11) })
  ];
  for (const lines of [saleLines, [...saleLines].reverse()]) {
    const { batches } = allocateStockBatches({ productId: ITEM, unit: "piece", stockEvents, saleLines: lines });
    assert.deepEqual(batches.map((batch) => batch.salesPesewas), [700, 400]);
  }
});

test("D4: a delivery dated before the opening stock keeps its date and is placed just after the opening", () => {
  const s = shop();
  const opening = s.count(at(5), 10, 10, { opening: true, unitCostPesewas: 300 });
  const early = s.delivery(at(6), 10, 320, { arrivedAt: at(2, 0) });
  const later = s.delivery(at(5, 12), 10, 350);
  s.sell(at(7), 12);
  const result = s.run();
  assert.deepEqual(result.batches.map((batch) => batch.id), [opening.id, early.id, later.id]);
  assert.deepEqual(result.batches.map((batch) => batch.soldMilli), [10_000, 2_000, 0]);
  assert.equal(result.batches[1].arrivedAt, at(2, 0));
});

test("D5: a cost of 0 is a real cost, no cost is null", () => {
  const s = shop();
  s.delivery(at(1), 2, 0);
  s.delivery(at(2), 2);
  s.sell(at(3), 3);
  const result = s.run();
  has(result.batches[0], { unitCostPesewas: 0, costOfSoldPesewas: 0, profitPesewas: 1_000, lossCostPesewas: 0 }, "free");
  has(result.batches[1], { unitCostPesewas: null, costOfSoldPesewas: null, profitPesewas: null, lossCostPesewas: null }, "no cost");
  has(result, { soldMilli: 3_000, costedSoldMilli: 2_000, profitPesewas: 1_000 }, "item");
});

test("no batch has a cost: the item's profit is null", () => {
  const s = shop();
  s.delivery(at(1), 2);
  s.sell(at(2), 1);
  has(s.run(), { soldMilli: 1_000, costedSoldMilli: 0, profitPesewas: null }, "item");
});

test("one unassigned line without a cost leaves the cost and profit of the group unknown", () => {
  const s = shop();
  s.delivery(at(1), 1, 300);
  s.sell(at(2), 3, { cost: 300 });
  has(s.run().unassigned, { salesPesewas: 1_000, costPesewas: 600, profitPesewas: 400 }, "all with a cost");
  s.sell(at(3), 1);
  has(s.run().unassigned, { soldMilli: 3_000, salesPesewas: 1_500, costPesewas: null, profitPesewas: null }, "one without");
});

test("a three-way split gives the last part the remainder: 333, 333, 334", () => {
  const s = shop({ unit: "kg", price: 333 });
  // 3.003 kg at 333 is 999.999, so 1,000.
  for (const day of [1, 2, 3]) s.delivery(at(day), 1.001, 100);
  s.sell(at(4), 3.003);
  assert.deepEqual(s.run().batches.map((batch) => batch.salesPesewas), [333, 333, 334]);
});

test("a loss that no batch can give is outstanding and the next delivery covers it, like a sale", () => {
  const s = shop();
  s.delivery(at(1), 2, 300);
  s.count(at(2), -5, 0, { reason: "expired" });
  has(s.run(), { onHandMilli: -3_000, lostMilli: 5_000 }, "short");
  s.delivery(at(3), 10, 300);
  const result = s.run();
  has(result.batches[0], { lostMilli: 2_000, soldOutBy: "loss" }, "A");
  has(result.batches[1], { lostMilli: 3_000, lostByReason: { expired: 3_000 }, leftMilli: 7_000, soldBeforeArrivalMilli: 0 }, "B");
  has(result, { onHandMilli: 7_000, lostMilli: 5_000 }, "item");
});

test("countedBeforeRecorded: the goods were already in a count when the delivery was recorded", () => {
  const s = shop();
  s.delivery(at(1), 10, 300);
  s.count(at(4), 5, 15);
  s.delivery(at(5), 5, 300, { arrivedAt: at(3, 0) });
  s.delivery(at(6), 5, 300, { arrivedAt: at(5, 0) });
  const result = s.run();
  assert.deepEqual(result.batches.map((batch) => [batch.source, batch.countedBeforeRecorded]), [
    ["delivery", false], ["delivery", true], ["found", false], ["delivery", false]
  ]);
  assert.equal(result.onHandMilli, 25_000, "on hand has the goods twice, as today");
});

test("collectSaleLines: one pass for many items; keypad and Other amount lines and other records never join", () => {
  const other = productIdFor(2);
  const items = [
    saleLine({ productId: ITEM, quantity: 2, cost: 300 }, { saved: true }),
    saleLine({ name: "Keypad", totalPesewas: 900 }),
    saleLine({ productId: null, name: "Other amount" }, { saved: true }),
    saleLine({ productId: other }, { saved: true })
  ];
  const record = sale({ id: productIdFor(60), items, createdAt: at(1) });
  const expense = { ...record, id: productIdFor(61), type: "expense" };
  const broken = { ...record, id: productIdFor(62), items_json: "{" };
  const all = collectSaleLines(new Map(), [record, expense, broken]);
  assert.deepEqual([...all.keys()], [ITEM, other]);
  assert.deepEqual(all.get(ITEM), [{
    saleId: record.id, createdAt: at(1), position: 0, productId: ITEM, quantityMilli: 2_000, unit: "piece", unitPricePesewas: 500, cost_at_sale_pesewas: 300
  }]);
  assert.equal(all.get(other)[0].position, 3);
  const wanted = collectSaleLines(new Map(), [record], new Set([other]));
  assert.deepEqual([...wanted.keys()], [other]);
  collectSaleLines(wanted, [{ ...record, id: productIdFor(63) }], new Set([other]));
  assert.equal(wanted.get(other).length, 2, "a second batch of sales adds to the same map");
});
