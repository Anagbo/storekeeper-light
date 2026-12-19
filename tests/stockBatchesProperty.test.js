import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { lineTotalPesewas } from "../src/lib/quantity.js";
import { collectSaleReversals, deriveOnHand, soldMilliByProduct } from "../src/utils/derivedStock.js";
import { allocateStockBatches, collectSaleLines } from "../src/utils/stockBatches.js";
import { randomBelow, runSequences, SHOP_ID, shuffle } from "./helpers/stockSteps.js";

// rules_global.batch_engine point 13, the property test: the sequences of stockCacheProperty with backdated
// deliveries and reversed stock events, checked after every step for every item, tracked or not.
const total = (list, field) => list.reduce((sum, entry) => sum + entry[field], 0);

function allocate({ products, stockEvents, transactions }) {
  const lines = collectSaleLines(new Map(), transactions, products.map(({ id }) => id));
  const reversedSaleIds = collectSaleReversals(transactions);
  return new Map(products.map(({ id, unit }) =>
    [id, allocateStockBatches({ productId: id, unit, stockEvents, saleLines: lines.get(id), reversedSaleIds })]));
}

function assertBatches(records, voided) {
  const { products, stockEvents, transactions } = records;
  const productIds = products.map(({ id }) => id);
  const sold = soldMilliByProduct(transactions, productIds);
  const onHand = deriveOnHand({ productIds, stockEvents, transactions });
  const results = allocate(records);
  for (const { id, name } of products) {
    const { batches, unassigned, before, ...item } = results.get(id);

    // 1. Everything sold is in a batch, unassigned or before.
    assert.equal(total(batches, "soldMilli") + unassigned.soldMilli + before.soldMilli, sold.get(id) ?? 0, `${name}: sold`);
    assert.equal(item.soldMilli, sold.get(id) ?? 0, `${name}: the item's sold`);

    // 2. On hand, from the code the app uses, is what is left minus what is outstanding.
    const left = total(batches, "leftMilli");
    assert.equal(left - unassigned.outstandingMilli - before.outstandingMilli, onHand.get(id), `${name}: on hand`);
    assert.equal(item.onHandMilli, onHand.get(id), `${name}: the item's on hand`);
    assert.ok(unassigned.outstandingMilli === 0 || left === 0, `${name}: nothing is left while a sale is outstanding`);

    // 3. No batch is below 0 and each adds up. Oldest first: after a batch with stock, none was touched.
    let hasStock = false;
    for (const batch of batches) {
      for (const field of ["soldMilli", "lostMilli", "leftMilli"]) assert.ok(batch[field] >= 0, `${name}: ${field}`);
      assert.ok(batch.quantityMilli > 0, `${name}: an empty batch`);
      assert.equal(batch.quantityMilli, batch.soldMilli + batch.lostMilli + batch.leftMilli, `${name}: quantity`);
      assert.equal(Object.values(batch.lostByReason).reduce((sum, lost) => sum + lost, 0), batch.lostMilli, `${name}: reasons`);
      if (hasStock) assert.equal(batch.soldMilli + batch.lostMilli, 0, `${name}: oldest first`);
      hasStock ||= batch.leftMilli > 0;
    }

    // 4. The money parts add up to the line totals, read here straight from the saved sales.
    const lineTotals = transactions
      .filter((record) => record.type === "sale" && !voided.has(record.id))
      .flatMap((record) => JSON.parse(record.items_json))
      .filter((line) => line.productId === id)
      .reduce((sum, line) => sum + lineTotalPesewas(line.unitPricePesewas, line.quantityMilli), 0);
    assert.equal(total(batches, "salesPesewas") + unassigned.salesPesewas + before.salesPesewas, lineTotals, `${name}: money`);
  }
  return results;
}

test("seeded stock changes: the batches always add up to the sales, the money and on hand", async () => {
  const seen = { backdated: 0, reversed: 0, unassigned: 0, before: 0, split: 0 };
  await runSequences({
    createDatabase: (seed) => createShopDatabase(SHOP_ID, { name: `stock-batches-property-${seed}` }),
    setDatabase: setCurrentShopDatabase,
    batches: true,
    // A price that does not divide, so a split line has a remainder; half a day between steps, so a
    // backdated delivery lands between earlier sales.
    pricePesewas: 333,
    stepMs: 12 * 3_600_000,
    check: async (database, voided, { seed, number }) => {
      const [products, stockEvents, transactions] = await Promise.all([
        database.products.toArray(), database.stockEvents.toArray(), database.transactions.toArray()
      ]);
      const results = assertBatches({ products, stockEvents, transactions }, voided);

      // 5. The same records in another order give the same result.
      const random = randomBelow(seed * 1_000 + number);
      const shuffled = allocate({ products, stockEvents: shuffle(stockEvents, random), transactions: shuffle(transactions, random) });
      assert.deepEqual(shuffled, results, "a shuffled order");

      if (number !== 50) return;
      seen.backdated += stockEvents.filter((event) => event.arrivedAt !== undefined).length;
      seen.reversed += stockEvents.filter((event) => event.reversalOf).length;
      for (const { batches, unassigned, before } of results.values()) {
        seen.unassigned += unassigned.soldMilli > 0;
        seen.before += before.soldMilli > 0;
        seen.split += batches.filter((batch) => batch.soldMilli > 0).length > 1;
      }
    }
  });
  // The sequences really reach what they are for.
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 0, `no sequence had: ${what}`);
});
