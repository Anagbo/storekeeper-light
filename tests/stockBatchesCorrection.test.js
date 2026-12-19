import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSaleReversals, deriveOnHand } from "../src/utils/derivedStock.js";
import { allocateStockBatches, collectSaleLines } from "../src/utils/stockBatches.js";
import { productIdFor, sale, saleLine, stockEvent } from "./helpers/builders.js";

// rules_global.delivery_correction point 8a: a corrected delivery line keeps the order position of the line it
// replaced. Figures worked out by hand, quantities in units, money in pesewas, price 500.
const ITEM = productIdFor(1);
const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
const milli = (units) => units * 1000;

let nextId = 100;
const id = () => productIdFor(nextId++);
const delivery = (createdAt, units, unitCostPesewas, fields = {}) =>
  stockEvent({ id: id(), productId: ITEM, kind: "in", signedQuantityMilli: milli(units), unitCostPesewas, createdAt, ...fields });

// What a correction writes: the reversal of the old event, and the new event at the old one's day.
function correct(old, createdAt, units, unitCostPesewas) {
  return [
    stockEvent({ id: id(), productId: ITEM, kind: "in", signedQuantityMilli: -old.signedQuantityMilli, reversalOf: old.id, createdAt }),
    delivery(createdAt, units, unitCostPesewas, { arrivedAt: old.arrivedAt ?? old.createdAt, correctionOf: old.id })
  ];
}

function sell(createdAt, units) {
  const line = saleLine({ productId: ITEM, quantityMilli: milli(units), unit: "piece", unitPricePesewas: 500 }, { saved: true });
  return sale({ id: id(), items: [line], amountPesewas: line.total_amount, createdAt });
}

function run(stockEvents, transactions) {
  const allocate = (events) => allocateStockBatches({
    productId: ITEM,
    unit: "piece",
    stockEvents: events,
    saleLines: collectSaleLines(new Map(), transactions, [ITEM]).get(ITEM),
    reversedSaleIds: collectSaleReversals(transactions)
  });
  const result = allocate(stockEvents);
  assert.deepEqual(allocate([...stockEvents].reverse()), result, "another record order gives the same result");
  assert.equal(result.onHandMilli, deriveOnHand({ productIds: [ITEM], stockEvents, transactions }).get(ITEM), "on hand");
  return result;
}

const figures = ({ batches }) => batches.map((batch) =>
  [batch.id, batch.soldMilli, batch.leftMilli, batch.salesPesewas, batch.costOfSoldPesewas, batch.profitPesewas]);

test("two deliveries backdated to one day: the corrected first one stays first", () => {
  const first = delivery(at(5), 10, 300, { arrivedAt: at(1, 0) });
  const second = delivery(at(6), 10, 350, { arrivedAt: at(1, 0) });
  const sales = [sell(at(7), 12)];
  assert.deepEqual(figures(run([first, second], sales)), [
    [first.id, 10_000, 0, 5_000, 3_000, 2_000],
    [second.id, 2_000, 8_000, 1_000, 700, 300]
  ]);

  const [reversal, corrected] = correct(first, at(8), 10, 320);
  const result = run([first, second, reversal, corrected], sales);
  assert.deepEqual(figures(result), [
    [corrected.id, 10_000, 0, 5_000, 3_200, 1_800],
    [second.id, 2_000, 8_000, 1_000, 700, 300]
  ]);
  assert.equal(result.onHandMilli, 8_000);
});

test("a correction of a correction follows the links to the first line", () => {
  const first = delivery(at(5), 10, 300, { arrivedAt: at(1, 0) });
  const second = delivery(at(6), 10, 350, { arrivedAt: at(1, 0) });
  const once = correct(first, at(8), 10, 320);
  const twice = correct(once[1], at(9), 8, 310);
  const result = run([first, second, ...once, ...twice], [sell(at(7), 12)]);
  assert.deepEqual(figures(result), [
    [twice[1].id, 8_000, 0, 4_000, 2_480, 1_520],
    [second.id, 4_000, 6_000, 2_000, 1_400, 600]
  ]);
  assert.equal(result.onHandMilli, 6_000);
});

test("two lines saved at the same millisecond: the corrected first one stays first", () => {
  const first = delivery(at(5), 10, 300);
  const second = delivery(at(5), 10, 350);
  const [reversal, corrected] = correct(first, at(8), 10, 300);
  const result = run([first, second, reversal, corrected], [sell(at(7), 12)]);
  assert.deepEqual(result.batches.map((batch) => [batch.id, batch.soldMilli]), [[corrected.id, 10_000], [second.id, 2_000]]);
});

test("a delivery without a chosen day: the old event and its reversal are left out as a pair", () => {
  const first = delivery(at(1), 100, 300);
  const second = delivery(at(2), 10, 350);
  const [reversal, corrected] = correct(first, at(4), 10, 300);
  const result = run([first, second, reversal, corrected], [sell(at(3), 12)]);
  assert.deepEqual(figures(result), [
    [corrected.id, 10_000, 0, 5_000, 3_000, 2_000],
    [second.id, 2_000, 8_000, 1_000, 700, 300]
  ]);
  assert.equal(result.batches[0].arrivedAt, at(1));
  assert.equal(result.lostMilli, 0);
});

test("a corrected line whose original is not on the phone uses its own time, and a broken link never hangs", () => {
  const second = delivery(at(6), 10, 350, { arrivedAt: at(1, 0) });
  const orphan = delivery(at(8), 10, 320, { arrivedAt: at(1, 0), correctionOf: productIdFor(9_999) });
  assert.deepEqual(run([second, orphan], []).batches.map((batch) => batch.id), [second.id, orphan.id]);

  const left = delivery(at(3), 1, 1);
  const right = delivery(at(4), 1, 1, { correctionOf: left.id });
  left.correctionOf = right.id;
  assert.equal(run([left, right], []).batches.length, 2);
});
