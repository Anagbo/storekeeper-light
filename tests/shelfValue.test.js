import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSaleReversals } from "../src/utils/derivedStock.js";
import { shelfValue } from "../src/utils/shelfValue.js";
import { allocateStockBatches, collectSaleLines } from "../src/utils/stockBatches.js";
import { productIdFor, sale, saleLine, stockEvent } from "./helpers/builders.js";

// rules_global.stock_leftovers point 4, worked out by hand through the real batch engine. Quantities in units,
// money in pesewas, every sale at 500.
const ITEM = productIdFor(1);
const at = (day) => new Date(2026, 10, day, 10).getTime();
const milli = (units) => Math.round(units * 1000);

function item(id = ITEM, unit = "piece") {
  let nextId = 100;
  const stockEvents = [];
  const transactions = [];
  const stock = (day, units, fields) => {
    const event = stockEvent({ id: productIdFor(nextId++), productId: id, signedQuantityMilli: milli(units), createdAt: at(day), ...fields });
    stockEvents.push(event);
    return event;
  };
  return {
    // No cost given: the delivery has none.
    deliver: (day, units, unitCostPesewas, fields = {}) => stock(day, units, { kind: "in", ...(unitCostPesewas !== undefined && { unitCostPesewas }), ...fields }),
    count: (day, signed, counted) => stock(day, signed, { kind: "count", countedQuantityMilli: milli(counted) }),
    reverse: (day, original) => stock(day, -original.signedQuantityMilli / 1000, { kind: original.kind, reversalOf: original.id }),
    sell: (day, units, fields = {}) => {
      const line = saleLine({ productId: id, quantityMilli: milli(units), unit, unitPricePesewas: 500, ...fields }, { saved: true });
      transactions.push(sale({ id: productIdFor(nextId++), items: [line], amountPesewas: line.total_amount, createdAt: at(day) }));
    },
    figures: () => allocateStockBatches({
      productId: id,
      unit,
      stockEvents,
      saleLines: collectSaleLines(new Map(), transactions, [id]).get(id),
      reversedSaleIds: collectSaleReversals(transactions)
    })
  };
}

// One item called Rice: its value (null = no row), how many items have no cost, and what is on hand.
function valueOf(rice) {
  const figures = rice.figures();
  const { totalPesewas, rows, noCostItems } = shelfValue(new Map([[ITEM, figures]]), new Map([[ITEM, "Rice"]]));
  assert.equal(totalPesewas, rows.reduce((sum, { pesewas }) => sum + pesewas, 0n), "the total is the sum of the rows");
  return { onHand: figures.onHandMilli / 1000, value: rows[0]?.pesewas ?? null, noCostItems };
}

test("one batch: what is left of it at its cost", () => {
  const rice = item();
  rice.deliver(1, 10, 300);
  rice.sell(2, 4);
  assert.deepEqual(valueOf(rice), { onHand: 6, value: 1_800n, noCostItems: 0 });
});

test("two batches: each at its own cost", () => {
  const rice = item();
  rice.deliver(1, 10, 300);
  rice.deliver(2, 5, 350);
  // 3,000 + 1,750
  assert.deepEqual(valueOf(rice), { onHand: 15, value: 4_750n, noCostItems: 0 });
});

test("sales took the oldest first: what is left is the newer goods", () => {
  const rice = item();
  rice.deliver(1, 10, 300);
  rice.deliver(2, 10, 350);
  rice.sell(3, 12);
  // 8 left of the second: 2,800 (2,400 had the newer been sold first)
  assert.deepEqual(valueOf(rice), { onHand: 8, value: 2_800n, noCostItems: 0 });
});

test("cap: sales before any stock leave more in the batches than on hand; the newest are kept", () => {
  const rice = item();
  rice.sell(1, 4);
  rice.deliver(2, 10, 300);
  rice.deliver(3, 5, 350);
  assert.equal(rice.figures().leftMilli, 15_000, "control: the batches have 4 more than on hand");
  // 11 on hand: 5 at 350 and 6 at 300 = 1,750 + 1,800
  assert.deepEqual(valueOf(rice), { onHand: 11, value: 3_550n, noCostItems: 0 });
});

test("cap: a batch with no cost that is cut away altogether is not counted as no cost", () => {
  const rice = item();
  rice.sell(1, 4);
  rice.deliver(2, 4);
  rice.deliver(3, 5, 350);
  assert.deepEqual(valueOf(rice), { onHand: 5, value: 1_750n, noCostItems: 0 });
});

test("cap: a batch with no cost still takes its place in what is on hand", () => {
  const rice = item();
  rice.sell(1, 4);
  rice.deliver(2, 10, 300);
  rice.deliver(3, 5);
  // 11 on hand: 5 with no cost, then 6 at 300
  assert.deepEqual(valueOf(rice), { onHand: 11, value: 1_800n, noCostItems: 1 });
});

test("a batch with no cost: left out, never 0 and never the cost of another delivery", () => {
  const rice = item();
  rice.deliver(1, 10);
  assert.deepEqual(valueOf(rice), { onHand: 10, value: null, noCostItems: 1 });
  rice.deliver(2, 2, 350);
  assert.deepEqual(valueOf(rice), { onHand: 12, value: 700n, noCostItems: 1 });
});

test("a batch with no cost that is sold out: nothing to say about it", () => {
  const rice = item();
  rice.deliver(1, 3);
  rice.deliver(2, 2, 350);
  rice.sell(3, 3);
  assert.deepEqual(valueOf(rice), { onHand: 2, value: 700n, noCostItems: 0 });
});

test("a cost of 0 is a real cost: a row of 0, not an item with no cost", () => {
  const rice = item();
  rice.deliver(1, 10, 0);
  assert.deepEqual(valueOf(rice), { onHand: 10, value: 0n, noCostItems: 0 });
});

test("fractions: rounded once for each batch, half up", () => {
  const rice = item(ITEM, "kg");
  rice.deliver(1, 1.5, 333);
  rice.deliver(2, 2.5, 333);
  // 499.5 is 500 and 832.5 is 833: 1,333 (4 kg at once would be 1,332)
  assert.deepEqual(valueOf(rice), { onHand: 4, value: 1_333n, noCostItems: 0 });
});

test("on hand zero and below zero: no row and no item with no cost", () => {
  const rice = item();
  rice.deliver(1, 3, 300);
  rice.sell(2, 3);
  assert.deepEqual(valueOf(rice), { onHand: 0, value: null, noCostItems: 0 });
  rice.sell(3, 2);
  assert.deepEqual(valueOf(rice), { onHand: -2, value: null, noCostItems: 0 });
});

test("below zero although a delivery still has goods: no value", () => {
  const rice = item();
  rice.sell(1, 8);
  rice.deliver(2, 5, 300);
  assert.equal(rice.figures().leftMilli, 5_000, "control");
  assert.deepEqual(valueOf(rice), { onHand: -3, value: null, noCostItems: 0 });
});

test("a corrected delivery: the wrong line and its reversal are left out", () => {
  const rice = item();
  const wrong = rice.deliver(1, 100, 300);
  rice.reverse(2, wrong);
  rice.deliver(2, 10, 320, { arrivedAt: at(1), correctionOf: wrong.id });
  assert.deepEqual(valueOf(rice), { onHand: 10, value: 3_200n, noCostItems: 0 });
});

test("found stock has no cost: the rest of the item keeps its value", () => {
  const rice = item();
  rice.deliver(1, 10, 300);
  rice.count(2, 2, 12);
  assert.deepEqual(valueOf(rice), { onHand: 12, value: 3_000n, noCostItems: 1 });
});

test("an item whose unit changed after it was sold has no value (batch_engine point 7)", () => {
  const rice = item();
  rice.deliver(1, 10, 300);
  rice.sell(2, 1, { unit: "kg" });
  assert.equal(rice.figures().unitChanged, true, "control");
  assert.deepEqual(valueOf(rice), { onHand: 9, value: null, noCostItems: 0 });
});

test("several items: biggest first, then by name; a removed item is in nothing; the total is the sum of the rows", () => {
  const ids = [1, 2, 3, 4, 5, 6].map(productIdFor);
  const items = new Map();
  const add = (id, units, cost) => {
    const one = item(id);
    one.deliver(1, units, cost);
    items.set(id, one.figures());
  };
  add(ids[0], 2, 300);
  add(ids[1], 10, 450);
  add(ids[2], 3, 200);
  add(ids[3], 99, 999);
  add(ids[4], 7);
  add(ids[5], 4);
  const names = new Map([[ids[0], "Soap"], [ids[1], "Rice"], [ids[2], "Milk"], [ids[4], "Salt"], [ids[5], "Tea"]]);
  assert.deepEqual(shelfValue(items, names), {
    totalPesewas: 5_700n,
    rows: [{ id: ids[1], name: "Rice", pesewas: 4_500n }, { id: ids[2], name: "Milk", pesewas: 600n }, { id: ids[0], name: "Soap", pesewas: 600n }],
    noCostItems: 2
  });
});

test("a total above the largest safe number stays exact", () => {
  const items = new Map();
  const names = new Map();
  for (const number of [1, 2]) {
    const one = item(productIdFor(number));
    one.deliver(1, 1, Number.MAX_SAFE_INTEGER);
    items.set(productIdFor(number), one.figures());
    names.set(productIdFor(number), `Item ${number}`);
  }
  assert.equal(shelfValue(items, names).totalPesewas, BigInt(Number.MAX_SAFE_INTEGER) * 2n);
});

test("nothing counted: a total of 0 and no rows", () => {
  assert.deepEqual(shelfValue(new Map(), new Map()), { totalPesewas: 0n, rows: [], noCostItems: 0 });
});
