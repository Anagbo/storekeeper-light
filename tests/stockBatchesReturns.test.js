import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { db } from "../src/db/db.js";
import { recomputeOnHand } from "../src/db/onHand.js";
import { loadStockBatches } from "../src/db/stockBatches.js";
import { lineTotalPesewas } from "../src/lib/quantity.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { lineRefund } from "../src/pos/returns/returnRules.js";
import { collectSaleReversals, deriveOnHand, soldMilliByProduct } from "../src/utils/derivedStock.js";
import { countedReturns, liveReturnsBySale } from "../src/utils/returnsCounted.js";
import { allocateStockBatches, collectSaleLines } from "../src/utils/stockBatches.js";
import { product, productIdFor, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";
import { randomBelow } from "./helpers/stockSteps.js";

// Returns (2.5.0) in the profit of a delivery: goods that went back on the shelf were never taken from a delivery, damaged
// goods stay sold and only their refund comes off, and the rest is shared oldest first, as before.
const BREAD = productIdFor(1);
const at = (day, hour = 9) => new Date(2026, 10, day, hour).getTime();
const milli = (pieces) => pieces * 1000;
let made = 0;
const nextId = () => productIdFor(5000 + (made += 1));

const delivery = (day, quantity, cost = 900) => stockEvent({ id: nextId(), productId: BREAD, quantity, unitCostPesewas: cost, createdAt: at(day) });
const sell = (day, quantity, price = 1200) => sale({
  id: nextId(), amountPesewas: quantity * price, createdAt: at(day), items: [saleLine({ quantity, unitPricePesewas: price, cost: 900 }, { saved: true })]
});
function giveBack(sold, day, quantity, destination = "shelf", { lineIndex = 0, before = 0 } = {}) {
  const line = JSON.parse(sold.items_json)[lineIndex];
  const refundPesewas = lineRefund(line, milli(before), milli(quantity));
  return {
    id: nextId(),
    ...returnRecord({
      sale: sold, offDebtPesewas: 0, paidBackPesewas: refundPesewas, paidBackMethod: "cash", now: at(day),
      lines: [{ lineIndex, productId: line.productId ?? null, quantityMilli: milli(quantity), refundPesewas, destination }]
    })
  };
}
const undoOf = (returned, day) => ({ id: nextId(), ...returnUndoRecord({ returned, now: at(day) }) });

// The figures of the item; what the batches think is on hand is always the stock figure of the app.
function figures(stockEvents, transactions, productId = BREAD) {
  const result = allocateStockBatches({
    productId, unit: "piece", stockEvents, reversedSaleIds: collectSaleReversals(transactions),
    saleLines: collectSaleLines(new Map(), transactions, null, liveReturnsBySale(transactions)).get(productId)
  });
  assert.equal(result.onHandMilli, deriveOnHand({ productIds: [productId], stockEvents, transactions }).get(productId), "on hand");
  assert.equal(result.soldMilli, soldMilliByProduct(transactions, [productId]).get(productId) ?? 0, "sold");
  return result;
}
const shown = ({ soldMilli, leftMilli, salesPesewas, profitPesewas, soldOutAt, daysToSellOut }) =>
  ({ sold: soldMilli / 1000, left: leftMilli / 1000, sales: salesPesewas, profit: profitPesewas, soldOutAt, days: daysToSellOut });

test("goods back on the shelf open a sold-out delivery again: no sold-out date, no days, and their refund is not in its sales", () => {
  const stock = [delivery(1, 10)];
  const [first, second] = [sell(3, 6), sell(5, 4)];
  assert.deepEqual(shown(figures(stock, [first, second]).batches[0]), { sold: 10, left: 0, sales: 12_000, profit: 3000, soldOutAt: at(5), days: 4 });
  const back = giveBack(first, 9, 2);
  assert.deepEqual(shown(figures(stock, [first, second, back]).batches[0]), { sold: 8, left: 2, sales: 9600, profit: 2400, soldOutAt: null, days: null });
  // Sold again: it is sold out on the day of that sale.
  assert.deepEqual(shown(figures(stock, [first, second, back, sell(12, 2)]).batches[0]), { sold: 10, left: 0, sales: 12_000, profit: 3000, soldOutAt: at(12), days: 11 });
});

test("a return recorded long after the sale changes the delivery that sale took from, and those after it", () => {
  const stock = [delivery(1, 10), delivery(2, 10, 1000)];
  const sales = [sell(3, 6), sell(4, 6)];
  assert.deepEqual(figures(stock, sales).batches.map((batch) => shown(batch).sold), [10, 2]);
  const { batches } = figures(stock, [...sales, giveBack(sales[0], 28, 2)]);
  assert.deepEqual(shown(batches[0]), { sold: 10, left: 0, sales: 12_000, profit: 3000, soldOutAt: at(4), days: 3 });
  assert.deepEqual(shown(batches[1]), { sold: 0, left: 10, sales: 0, profit: 0, soldOutAt: null, days: null });
  assert.equal(batches[1].firstSaleAt, null);
});

test("damaged goods stay sold: the cost stays, the refund comes off the sales, and the profit falls", () => {
  const stock = [delivery(1, 10)];
  const sales = [sell(3, 6), sell(5, 4)];
  const { batches: [batch] } = figures(stock, [...sales, giveBack(sales[0], 9, 2, "damaged")]);
  assert.deepEqual(shown(batch), { sold: 10, left: 0, sales: 9600, profit: 600, soldOutAt: at(5), days: 4 });
  assert.equal(batch.costOfSoldPesewas, 9000);
});

test("one line in parts: some back on the shelf, some damaged; the refunds of all of it leave nothing of its sales", () => {
  const stock = [delivery(1, 10)];
  const sold = sale({ id: nextId(), amountPesewas: 999, createdAt: at(3), items: [saleLine({ quantity: 3, unitPricePesewas: 333 }, { saved: true })] });
  const parts = [giveBack(sold, 4, 1), giveBack(sold, 5, 1, "damaged", { before: 1 })];
  assert.deepEqual(shown(figures(stock, [sold, ...parts]).batches[0]), { sold: 2, left: 8, sales: 333, profit: 333 - 1800, soldOutAt: null, days: null });
  assert.deepEqual(shown(figures(stock, [sold, ...parts, giveBack(sold, 6, 1, "shelf", { before: 2 })]).batches[0]), { sold: 1, left: 9, sales: 0, profit: -900, soldOutAt: null, days: null });
});

test("a sale of which everything went back on the shelf leaves the deliveries as if it never was", () => {
  const stock = [delivery(1, 5), delivery(2, 5)];
  const [stays, goes] = [sell(3, 4), sell(4, 3)];
  const plain = figures(stock, [stays]);
  const after = figures(stock, [stays, goes, giveBack(goes, 8, 3)]);
  assert.deepEqual({ ...after, lastSaleAt: null }, { ...plain, lastSaleAt: null });
  assert.equal(after.lastSaleAt, at(4), "the last sale is a sale: sales stay as sold");
});

test("an undone return gives back exactly the earlier figures; a refused one counts for nothing", () => {
  const stock = [delivery(1, 10), delivery(2, 3)];
  const sales = [sell(3, 6), sell(5, 6)];
  const plain = figures(stock, sales);
  for (const destination of ["shelf", "damaged"]) {
    const back = giveBack(sales[0], 9, 2, destination);
    assert.notDeepEqual(figures(stock, [...sales, back]), plain);
    assert.deepEqual(figures(stock, [...sales, back, undoOf(back, 20)]), plain, `undone, ${destination}`);
    assert.deepEqual(figures(stock, [...sales, { ...back, refused: true }]), plain, `refused, ${destination}`);
  }
  // A return of a sale that was undone gives nothing back either.
  assert.deepEqual(figures(stock, [...sales, saleReversal(sales[1]), giveBack(sales[1], 9, 1)]), figures(stock, [...sales, saleReversal(sales[1])]));
});

test("money given back for a line without an item is not in any delivery", () => {
  const stock = [delivery(1, 10)];
  const sold = sale({ id: nextId(), amountPesewas: 1700, createdAt: at(3), items: [saleLine({ name: "Other amount", totalPesewas: 500 }), saleLine({ quantity: 1, unitPricePesewas: 1200 }, { saved: true })] });
  const plain = figures(stock, [sold]);
  assert.deepEqual(figures(stock, [sold, giveBack(sold, 4, 1, null)]), plain);
  assert.equal(shown(figures(stock, [sold, giveBack(sold, 4, 1, "shelf", { lineIndex: 1 })]).batches[0]).left, 10, "the second line, not the first");
});

test("goods sold before the first delivery, or that no delivery covers, come off their own group", () => {
  const early = sell(1, 4);
  assert.deepEqual(figures([delivery(2, 10)], [early, giveBack(early, 8, 1)]).before, { soldMilli: 3000, outstandingMilli: 3000, salesPesewas: 3600, costPesewas: 2700, profitPesewas: 900 });
  const over = sell(3, 6);
  const { unassigned, batches } = figures([delivery(2, 2)], [over, giveBack(over, 8, 3)]);
  assert.deepEqual([shown(batches[0]).sold, unassigned.soldMilli, unassigned.outstandingMilli], [2, 1000, 1000]);
  assert.equal(batches[0].salesPesewas + unassigned.salesPesewas, 3600);
});

test("from the database: the same figures, on hand is the item’s own stock figure, and without the right to costs there is none", async () => {
  const bread = product({ id: BREAD, trackStock: true });
  const sales = [sell(3, 6), sell(5, 4)];
  const [shelf, damaged] = [giveBack(sales[0], 9, 2), giveBack(sales[1], 10, 1, "damaged")];
  const stock = [delivery(1, 10)];
  await db.products.put(bread);
  await db.stockEvents.bulkPut(stock);
  const read = async (...records) => {
    await db.transactions.clear();
    await db.transactions.bulkPut(records);
    await recomputeOnHand(null, db);
    const all = (await loadStockBatches({ withCost: true, now: at(20) })).get(BREAD);
    assert.equal(all.onHandMilli, (await db.products.get(BREAD)).onHandMilli);
    return all;
  };
  const before = await read(...sales);
  const after = await read(...sales, shelf, damaged);
  assert.deepEqual(shown(after.batches[0]), { sold: 8, left: 2, sales: 8400, profit: 1200, soldOutAt: null, days: null });
  assert.deepEqual([after.windowSoldMilli, after.lastSaleAt], [before.windowSoldMilli, before.lastSaleAt], "how fast it sells counts the sales as sold");
  const hidden = (await loadStockBatches({ withCost: false, now: at(20) })).get(BREAD);
  assert.deepEqual([hidden.batches[0].profitPesewas, hidden.batches[0].leftMilli], [null, 2000]);
  assert.deepEqual(await read(...sales, shelf, damaged, undoOf(shelf, 11), undoOf(damaged, 12)), before, "undone");
});

// Deliveries, losses, counts and sales of three items, by a fixed seed. Times are plain numbers, the same in every zone.
function generated(seed, salesWanted, { returns = false } = {}) {
  const below = randomBelow(seed);
  const [stockEvents, transactions] = [[], []];
  const back = new Map();
  let now = Date.UTC(2026, 0, 1, 6);
  let number = seed * 100_000;
  const id = () => productIdFor(number += 1);
  const items = [1, 2, 3].map(productIdFor);
  for (let sold = 0; sold < salesWanted;) {
    now += (1 + below(90)) * 60_000;
    const productId = items[below(3)];
    const step = below(20);
    if (step === 0) {
      stockEvents.push(stockEvent({ id: id(), productId, quantity: 20 + below(80), unitCostPesewas: 500 + below(400), createdAt: now }));
    } else if (step === 1) {
      stockEvents.push(stockEvent({ id: id(), productId, kind: "adjust", reason: "damaged", signedQuantityMilli: -milli(1 + below(3)), createdAt: now }));
    } else if (step === 2 && below(5) === 0) {
      const counted = milli(below(40));
      const onHand = deriveOnHand({ productIds: [productId], stockEvents, transactions }).get(productId);
      stockEvents.push(stockEvent({ id: id(), productId, kind: "count", countedQuantityMilli: counted, signedQuantityMilli: counted - onHand, createdAt: now }));
    } else if (returns && step < 7 && transactions.length) {
      const from = transactions[below(transactions.length)];
      if (from.type === "return" && below(3) === 0) transactions.push({ id: id(), ...returnUndoRecord({ returned: from, now }) });
      if (from.type !== "sale") continue;
      const lineIndex = below(JSON.parse(from.items_json).length);
      const line = JSON.parse(from.items_json)[lineIndex];
      const key = `${from.id} ${lineIndex}`;
      const already = back.get(key) ?? 0;
      if (already === line.quantityMilli) continue;
      const quantityMilli = milli(1 + below((line.quantityMilli - already) / 1000));
      back.set(key, already + quantityMilli);
      const refundPesewas = lineRefund(line, already, quantityMilli);
      transactions.push({ id: id(), ...returnRecord({
        sale: from, offDebtPesewas: 0, paidBackPesewas: refundPesewas, paidBackMethod: "momo", now,
        lines: [{ lineIndex, productId: line.productId, quantityMilli, refundPesewas, destination: below(3) ? "shelf" : "damaged" }]
      }) });
    } else {
      sold += 1;
      const lines = Array.from({ length: 1 + below(3) }, () => saleLine({ productId: items[below(3)], quantity: 1 + below(6), unitPricePesewas: 700 + below(333), ...(below(4) && { cost: 600 }) }, { saved: true }));
      const record = sale({ id: id(), createdAt: now, items: lines });
      transactions.push(record);
      if (below(25) === 0) transactions.push(saleReversal(record, { id: id(), createdAt: now + 1 }));
    }
  }
  return { items, stockEvents, transactions };
}

test("a thousand sales with returns: on hand, the goods and the money always add up", () => {
  const seen = { shelf: 0, damaged: 0, undone: 0 };
  for (const seed of [1, 2, 3, 4]) {
    const { items, stockEvents, transactions } = generated(seed, 250, { returns: true });
    const reversed = collectSaleReversals(transactions);
    seen.undone += transactions.filter(({ type }) => type === "return_undo").length;
    for (const productId of items) {
      const result = figures(stockEvents, transactions, productId);
      const total = (field) => result.batches.reduce((sum, batch) => sum + batch[field], result.unassigned[field] + result.before[field]);
      assert.equal(total("soldMilli"), result.soldMilli);
      let money = 0;
      for (const record of transactions) {
        if (record.type !== "sale" || reversed.has(record.id)) continue;
        for (const line of JSON.parse(record.items_json)) if (line.productId === productId) money += lineTotalPesewas(line.unitPricePesewas, line.quantityMilli);
      }
      for (const { lines } of countedReturns(transactions)) {
        for (const line of lines) {
          if (line.productId !== productId) continue;
          money -= line.refundPesewas;
          seen[line.destination] += 1;
        }
      }
      assert.equal(total("salesPesewas"), money, "sales less refunds");
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 0, `no return was: ${what}`);
});

test("without returns nothing changed: the figures of 4,000 sales are those of the code before returns", () => {
  const { items, stockEvents, transactions } = generated(7, 4000);
  const lines = collectSaleLines(new Map(), transactions, null, liveReturnsBySale(transactions));
  const results = items.map((productId) => allocateStockBatches({ productId, unit: "piece", stockEvents, saleLines: lines.get(productId), reversedSaleIds: collectSaleReversals(transactions) }));
  assert.ok(results.every(({ batches }) => batches.length > 50));
  // The two day counts follow the clock of the computer, and are worked out from the times that are here.
  const text = JSON.stringify(results, (key, value) => (key === "daysToSellOut" || key === "daysSelling" ? undefined : value));
  assert.equal(createHash("sha256").update(text).digest("hex"), "081a2a2ff98d07eb32cc53b214d4d69459b9dca102c8e5216bcec7a2e371758e", "worked out with the code of 1d1274af");
});
